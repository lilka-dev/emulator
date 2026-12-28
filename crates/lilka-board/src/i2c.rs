//! ESP32-S3 I2C controllers with nothing attached to the bus: pull-ups keep SDA
//! high, so every acknowledged byte ends in NACK and reads return 0xff.
const BASES: [u32; 2] = [0x60013000, 0x60027000];
const FIRST_INTERRUPT: u32 = 42;
const CTR: usize = 1;
const FIFO_DATA: usize = 0x1c / 4;
const INT_RAW: usize = 0x20 / 4;
const INT_CLR: usize = 0x24 / 4;
const INT_ENA: usize = 0x28 / 4;
const INT_STATUS: usize = 0x2c / 4;
const COMMANDS: std::ops::Range<usize> = 0x58 / 4..0x78 / 4;
const SCL_SP_CONF: usize = 0x80 / 4;
const REGISTERS: usize = 0x100 / 4;

const TRANS_START: u32 = 1 << 5;
const SELF_CLEARING: u32 = TRANS_START | (1 << 10) | (1 << 11);
const END_DETECT: u32 = 1 << 3;
const TRANS_COMPLETE: u32 = 1 << 7;
const NACK: u32 = 1 << 10;

pub struct I2c {
    registers: [[u32; REGISTERS]; 2],
}
impl Default for I2c {
    fn default() -> Self {
        Self {
            registers: [[0; REGISTERS]; 2],
        }
    }
}
impl I2c {
    fn slot(address: u32) -> Option<(usize, usize)> {
        let port = BASES
            .iter()
            .position(|base| (*base..base + 0x1000).contains(&address))?;
        Some((port, (address - BASES[port]) as usize / 4))
    }
    pub fn handles(address: u32) -> bool {
        Self::slot(address).is_some()
    }
    pub fn read(&self, address: u32) -> u32 {
        let Some((port, register)) = Self::slot(address) else {
            return 0;
        };
        let registers = &self.registers[port];
        match register {
            FIFO_DATA => 0xff,
            INT_STATUS => registers[INT_RAW] & registers[INT_ENA],
            _ => registers.get(register).copied().unwrap_or(0),
        }
    }
    pub fn write(&mut self, address: u32, value: u32, interrupts: &mut u128) {
        let Some((port, register)) = Self::slot(address) else {
            return;
        };
        let registers = &mut self.registers[port];
        match register {
            CTR => {
                registers[CTR] = value & !SELF_CLEARING;
                if value & TRANS_START != 0 {
                    run_commands(registers);
                }
            }
            INT_CLR => registers[INT_RAW] &= !value,
            SCL_SP_CONF => registers[SCL_SP_CONF] = value & !1,
            FIFO_DATA | INT_RAW | INT_STATUS | REGISTERS.. => {}
            _ => registers[register] = value,
        }
        let source = 1 << (FIRST_INTERRUPT + port as u32);
        if registers[INT_RAW] & registers[INT_ENA] != 0 {
            *interrupts |= source;
        } else {
            *interrupts &= !source;
        }
    }
    pub fn reset(&mut self, port: usize, interrupts: &mut u128) {
        self.registers[port].fill(0);
        *interrupts &= !(1 << (FIRST_INTERRUPT + port as u32));
    }
}
fn run_commands(registers: &mut [u32; REGISTERS]) {
    for index in COMMANDS {
        let command = registers[index];
        registers[index] |= 1 << 31;
        let event = match (command >> 11) & 7 {
            1 if command & (1 << 8) != 0 => NACK,
            2 => TRANS_COMPLETE,
            4 => END_DETECT,
            _ => continue,
        };
        registers[INT_RAW] |= event;
        return;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn empty_bus_answers_an_address_with_nack() {
        let mut i2c = I2c::default();
        let mut interrupts = 0;
        for (base, source) in [(BASES[0], 42), (BASES[1], 43)] {
            i2c.write(base + 0x28, NACK | TRANS_COMPLETE, &mut interrupts);
            i2c.write(base + 0x58, 6 << 11, &mut interrupts);
            i2c.write(base + 0x5c, (1 << 11) | (1 << 8) | 1, &mut interrupts);
            i2c.write(base + 0x60, 2 << 11, &mut interrupts);
            assert_eq!(interrupts, 0);
            i2c.write(base + 4, TRANS_START, &mut interrupts);
            assert_eq!(i2c.read(base + 0x2c), NACK);
            assert_eq!(i2c.read(base + 4) & TRANS_START, 0);
            assert_eq!(i2c.read(base + 0x60) >> 31, 0);
            assert_eq!(interrupts, 1 << source);
            i2c.write(base + 0x24, NACK, &mut interrupts);
            assert_eq!(interrupts, 0);
        }
    }
    #[test]
    fn unacknowledged_transfer_completes_and_reads_pull_ups() {
        let mut i2c = I2c::default();
        let mut interrupts = 0;
        i2c.write(BASES[0] + 0x58, (3 << 11) | 1, &mut interrupts);
        i2c.write(BASES[0] + 0x5c, 2 << 11, &mut interrupts);
        i2c.write(BASES[0] + 4, TRANS_START, &mut interrupts);
        assert_eq!(i2c.read(BASES[0] + 0x20), TRANS_COMPLETE);
        assert_eq!(i2c.read(BASES[0] + 0x1c), 0xff);
        assert_eq!(interrupts, 0);
        i2c.reset(0, &mut interrupts);
        assert_eq!(i2c.read(BASES[0] + 0x20), 0);
    }
}
