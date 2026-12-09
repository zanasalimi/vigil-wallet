use std::collections::BTreeMap;

use alloy_primitives::{Address, B256, U256, b256};
use revm::Inspector;
use revm::bytecode::opcode;
use revm::interpreter::interpreter_types::{InputsTr, Jumps, LegacyBytecode, StackTr};
use revm::interpreter::{
    CallInputs, CallOutcome, CreateInputs, CreateOutcome, InstructionResult, Interpreter,
    InterpreterTypes,
};
use revm::primitives::Log;

use crate::outcome::{EnvOpcode, EnvRead, Halt};

const TRANSFER: B256 = b256!("ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef");
const APPROVAL: B256 = b256!("8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925");
const APPROVAL_FOR_ALL: B256 =
    b256!("17307eab39ab6107e8899845ad3d59bd9653f200f220920489ca2b5937696c31");
const TRANSFER_SINGLE: B256 =
    b256!("c3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62");
const TRANSFER_BATCH: B256 =
    b256!("4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb");

/// Which environment values a word derives from, one bit per [`EnvOpcode`] that can differ
/// between the simulation and inclusion.
type Taint = u16;

const TAINTED: [(Taint, EnvOpcode); 9] = [
    (1 << 0, EnvOpcode::Timestamp),
    (1 << 1, EnvOpcode::Number),
    (1 << 2, EnvOpcode::Coinbase),
    (1 << 3, EnvOpcode::Prevrandao),
    (1 << 4, EnvOpcode::BlockHash),
    (1 << 5, EnvOpcode::BaseFee),
    (1 << 6, EnvOpcode::BlobBaseFee),
    (1 << 7, EnvOpcode::GasLimit),
    (1 << 8, EnvOpcode::GasPrice),
];

fn source_taint(read: EnvOpcode) -> Taint {
    TAINTED
        .iter()
        .find(|(_, opcode)| *opcode == read)
        .map_or(0, |(bit, _)| *bit)
}

/// One call or create in progress.
#[derive(Default)]
struct Frame {
    reads: Vec<(EnvOpcode, Address)>,
    /// Value moved here or in a callee that has already returned.
    moved_value: bool,
    /// The code that runs in this frame.
    contract: Option<Address>,
    /// Taint of each word on the stack, in step with the interpreter's stack.
    stack: Vec<Taint>,
    /// Taint of anything written to memory; tracked as one value for the whole memory.
    memory: Taint,
    /// Taint this frame and its callees read, which is what their caller can learn from them.
    seen: Taint,
    /// Taint of the memory the caller passed as call data.
    calldata: Taint,
    /// Taint of every jump condition and destination, and of every call's operands.
    branched_on: Taint,
}

impl Frame {
    fn top(&self, depth_from_top: usize) -> Taint {
        self.stack
            .len()
            .checked_sub(depth_from_top + 1)
            .and_then(|index| self.stack.get(index))
            .copied()
            .unwrap_or(0)
    }

    /// Mirrors one instruction on the shadow stack. Words from outside the frame's own code
    /// (call data, storage, memory) carry whatever was stored there.
    fn track(&mut self, op: u8, depth: usize, stored: &mut Taint) {
        // The interpreter is the authority on how deep the stack is.
        self.stack.resize(depth, 0);
        match op {
            opcode::DUP1..=opcode::DUP16 => {
                let word = self.top(usize::from(op - opcode::DUP1));
                self.stack.push(word);
            }
            opcode::SWAP1..=opcode::SWAP16 => {
                let len = self.stack.len();
                let other = usize::from(op - opcode::SWAP1) + 1;
                if let Some(low) = len.checked_sub(other + 1) {
                    self.stack.swap(len - 1, low);
                }
            }
            _ => self.generic(op, stored),
        }
    }

    fn generic(&mut self, op: u8, stored: &mut Taint) {
        let Some(info) = revm::bytecode::OpCode::info_by_op(op) else {
            return;
        };
        let inputs = usize::from(info.inputs());
        let mut taint = (0..inputs).fold(0, |all, depth| all | self.top(depth));
        let value = self.top(1);
        match op {
            opcode::JUMP | opcode::JUMPI => self.branched_on |= taint,
            opcode::MSTORE | opcode::MSTORE8 => self.memory |= value,
            opcode::SSTORE | opcode::TSTORE => *stored |= value,
            opcode::MLOAD | opcode::KECCAK256 => taint |= self.memory,
            opcode::SLOAD | opcode::TLOAD => taint |= *stored,
            // The result of a call is settled when it returns, and the data it hands back is
            // what the callee read.
            // Which account is called, with what value and data, is decided here, so an
            // environment value behind any of them decides what moves as surely as a jump.
            // Memory holds the call data, or the code a create deploys.
            opcode::CALL
            | opcode::CALLCODE
            | opcode::DELEGATECALL
            | opcode::STATICCALL
            | opcode::CREATE
            | opcode::CREATE2 => {
                self.branched_on |= taint | self.memory;
                taint = 0;
            }
            opcode::CALLDATALOAD | opcode::CALLDATASIZE => taint |= self.calldata,
            opcode::CALLDATACOPY => self.memory |= self.calldata,
            opcode::RETURNDATASIZE | opcode::RETURNDATACOPY => taint |= self.memory,
            _ => {}
        }
        let kept = self.stack.len().saturating_sub(inputs);
        self.stack.truncate(kept);
        let source = EnvOpcode::from_opcode(op).map_or(0, source_taint);
        self.seen |= source;
        let result = taint | source;
        for _ in 0..info.outputs() {
            self.stack.push(result);
        }
    }
}

/// Enforces the instruction budget and the memory cap, and records environment reads on
/// the paths that actually execute.
///
/// Once a limit is hit every remaining frame is halted at its next instruction. Halting only
/// the frame that hit the limit would let its caller carry on down a path the real chain
/// would never take, and the simulation would report that path as the outcome.
pub(crate) struct Guard {
    max_steps: u64,
    steps: u64,
    aborted: Option<Halt>,
    frames: Vec<Frame>,
    /// Taint of anything written to storage in this transaction.
    stored: Taint,
    /// Whether any execution of the read was on a value path.
    env_reads: BTreeMap<(EnvOpcode, Address), bool>,
}

impl Guard {
    pub(crate) fn new(max_steps: u64) -> Self {
        Self {
            max_steps,
            steps: 0,
            aborted: None,
            frames: Vec::new(),
            stored: 0,
            env_reads: BTreeMap::new(),
        }
    }

    pub(crate) fn aborted(&self) -> Option<Halt> {
        self.aborted
    }

    pub(crate) fn into_env_reads(mut self) -> Vec<EnvRead> {
        // Frames still open were cut short by a limit.
        while self.close_frame() {}
        self.env_reads
            .into_iter()
            .map(|((opcode, contract), value_path)| EnvRead {
                opcode,
                contract,
                value_path,
            })
            .collect()
    }

    fn note_frame_result(&mut self, result: InstructionResult) {
        if result == InstructionResult::MemoryLimitOOG && self.aborted.is_none() {
            self.aborted = Some(Halt::MemoryLimit);
        }
    }

    fn open_frame(&mut self, moves_value: bool) {
        // Memory is tracked as one value, so the callee is handed all of the caller's taint.
        let calldata = self.frames.last().map_or(0, |caller| caller.memory);
        self.frames.push(Frame {
            moved_value: moves_value,
            calldata,
            ..Frame::default()
        });
    }

    /// A callee's value movement belongs to every caller above it, because each of them decided
    /// to make the call.
    fn close_frame(&mut self) -> bool {
        let Some(frame) = self.frames.pop() else {
            return false;
        };
        for read in frame.reads {
            let on_path = self.env_reads.entry(read).or_insert(false);
            *on_path |= frame.moved_value;
        }
        // Which way a branch went is exactly what differs on chain, so a read that decides one
        // is on the value path whether or not this run moved anything down the branch taken.
        if let Some(contract) = frame.contract {
            for (bit, opcode) in TAINTED {
                if frame.branched_on & bit != 0 {
                    self.env_reads.insert((opcode, contract), true);
                }
            }
        }
        if let Some(parent) = self.frames.last_mut() {
            parent.moved_value |= frame.moved_value;
            parent.seen |= frame.seen;
            parent.memory |= frame.seen;
            // The word the call left on the parent's stack says whether the callee got
            // through, which is as good as reading what it read.
            if let Some(result) = parent.stack.last_mut() {
                *result |= frame.seen;
            }
        }
        true
    }

    fn note_value_moved(&mut self) {
        if let Some(frame) = self.frames.last_mut() {
            frame.moved_value = true;
        }
    }
}

/// Every compiled call pushes `GAS` right before the call opcode. Only a `GAS` used for some
/// other purpose lets a contract branch on what is left.
fn forwards_gas(next: Option<&u8>) -> bool {
    matches!(
        next,
        Some(&(opcode::CALL | opcode::CALLCODE | opcode::DELEGATECALL | opcode::STATICCALL))
    )
}

fn is_token_event(log: &Log) -> bool {
    log.topics().first().is_some_and(|topic| {
        [
            TRANSFER,
            APPROVAL,
            APPROVAL_FOR_ALL,
            TRANSFER_SINGLE,
            TRANSFER_BATCH,
        ]
        .contains(topic)
    })
}

impl<CTX, INTR: InterpreterTypes> Inspector<CTX, INTR> for Guard {
    fn step(&mut self, interp: &mut Interpreter<INTR>, _context: &mut CTX) {
        if self.aborted.is_none() {
            self.steps = self.steps.saturating_add(1);
            if self.steps > self.max_steps {
                self.aborted = Some(Halt::StepBudget);
            }
        }
        if self.aborted.is_some() {
            interp.halt(InstructionResult::OutOfGas);
            return;
        }
        let op = interp.bytecode.opcode();
        let depth = interp.stack.len();
        let contract = interp
            .input
            .bytecode_address()
            .copied()
            .unwrap_or_else(|| interp.input.target_address());
        if let Some(frame) = self.frames.last_mut() {
            frame.contract.get_or_insert(contract);
            frame.track(op, depth, &mut self.stored);
        }
        let Some(read) = EnvOpcode::from_opcode(op) else {
            return;
        };
        if read == EnvOpcode::GasLeft {
            let next = interp
                .bytecode
                .bytecode_slice()
                .get(interp.bytecode.pc().saturating_add(1));
            if forwards_gas(next) {
                return;
            }
        }
        if let Some(frame) = self.frames.last_mut() {
            frame.reads.push((read, contract));
        }
    }

    fn call(&mut self, _context: &mut CTX, inputs: &mut CallInputs) -> Option<CallOutcome> {
        self.open_frame(inputs.transfers_value());
        None
    }

    fn call_end(&mut self, _context: &mut CTX, _inputs: &CallInputs, outcome: &mut CallOutcome) {
        self.note_frame_result(outcome.result.result);
        self.close_frame();
    }

    fn create(&mut self, _context: &mut CTX, inputs: &mut CreateInputs) -> Option<CreateOutcome> {
        self.open_frame(inputs.value() > U256::ZERO);
        None
    }

    fn create_end(
        &mut self,
        _context: &mut CTX,
        _inputs: &CreateInputs,
        outcome: &mut CreateOutcome,
    ) {
        self.note_frame_result(outcome.result.result);
        self.close_frame();
    }

    fn log(&mut self, _context: &mut CTX, log: Log) {
        if is_token_event(&log) {
            self.note_value_moved();
        }
    }

    fn selfdestruct(&mut self, _contract: Address, _target: Address, value: U256) {
        if value > U256::ZERO {
            self.note_value_moved();
        }
    }
}
