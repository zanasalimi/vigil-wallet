use std::collections::BTreeMap;

use alloy_primitives::{Address, B256, U256, b256};
use revm::Inspector;
use revm::bytecode::opcode;
use revm::interpreter::interpreter_types::{InputsTr, Jumps, LegacyBytecode};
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

/// One call or create in progress.
#[derive(Default)]
struct Frame {
    reads: Vec<(EnvOpcode, Address)>,
    /// Value moved here or in a callee that has already returned.
    moved_value: bool,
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
        self.frames.push(Frame {
            moved_value: moves_value,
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
        if let Some(parent) = self.frames.last_mut() {
            parent.moved_value |= frame.moved_value;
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
        let Some(read) = EnvOpcode::from_opcode(interp.bytecode.opcode()) else {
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
        let contract = interp
            .input
            .bytecode_address()
            .copied()
            .unwrap_or_else(|| interp.input.target_address());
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
