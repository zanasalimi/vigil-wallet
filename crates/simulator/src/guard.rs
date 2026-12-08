use std::collections::BTreeSet;

use revm::Inspector;
use revm::interpreter::interpreter_types::{InputsTr, Jumps};
use revm::interpreter::{
    CallInputs, CallOutcome, CreateInputs, CreateOutcome, InstructionResult, Interpreter,
    InterpreterTypes,
};

use crate::outcome::{EnvOpcode, EnvRead, Halt};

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
    env_reads: BTreeSet<EnvRead>,
}

impl Guard {
    pub(crate) fn new(max_steps: u64) -> Self {
        Self {
            max_steps,
            steps: 0,
            aborted: None,
            env_reads: BTreeSet::new(),
        }
    }

    pub(crate) fn aborted(&self) -> Option<Halt> {
        self.aborted
    }

    pub(crate) fn into_env_reads(self) -> Vec<EnvRead> {
        self.env_reads.into_iter().collect()
    }

    fn note_frame_result(&mut self, result: InstructionResult) {
        if result == InstructionResult::MemoryLimitOOG && self.aborted.is_none() {
            self.aborted = Some(Halt::MemoryLimit);
        }
    }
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
        if let Some(opcode) = EnvOpcode::from_opcode(interp.bytecode.opcode()) {
            let contract = interp
                .input
                .bytecode_address()
                .copied()
                .unwrap_or_else(|| interp.input.target_address());
            self.env_reads.insert(EnvRead { opcode, contract });
        }
    }

    fn call_end(&mut self, _context: &mut CTX, _inputs: &CallInputs, outcome: &mut CallOutcome) {
        self.note_frame_result(outcome.result.result);
    }

    fn create_end(
        &mut self,
        _context: &mut CTX,
        _inputs: &CreateInputs,
        outcome: &mut CreateOutcome,
    ) {
        self.note_frame_result(outcome.result.result);
    }
}
