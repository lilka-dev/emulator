use crate::bus::Device;
/// Input voltage at the highest code without attenuation, at 2.5 and at 6 dB.
const FULL_SCALE_UV: [u64; 3] = [950_000, 1_250_000, 1_750_000];
/// Code for the 850 mV calibration point at 12 dB, where the converter is not linear.
const CALIBRATION_CODE_12DB: u32 = 1003;

fn sample(input_uv: u32, attenuation: usize) -> u32 {
    let code = match FULL_SCALE_UV.get(attenuation) {
        Some(full_scale) => u64::from(input_uv) * 4095 / full_scale,
        None => {
            // Inverse of the curve-fitting correction in ESP-IDF's esp_adc_cal.
            let input = f64::from(input_uv.min(3_300_000)) / 1000.0;
            let mut linear = input;
            for _ in 0..16 {
                let error = -0.644
                    + linear
                        * (-0.06443
                            + linear
                                * (1.297_891e-4 + linear * (-7.076_972e-8 + linear * 1.3515e-11)));
                linear = input + error;
            }
            (linear.max(0.0) * f64::from(CALIBRATION_CODE_12DB) / 850.0).round() as u64
        }
    };
    code.min(4095) as u32
}

/// eFuse BLOCK2 with version 1 ADC calibration that matches `sample`.
pub fn calibration_efuse() -> [u32; 8] {
    let code = |attenuation: usize| sample(850_000, attenuation);
    let fields = [
        (128, 2, 1),
        (201, 8, code(0) - code(1) - 800),
        (209, 8, code(1) - code(2) - 700),
        (217, 8, code(2) - CALIBRATION_CODE_12DB - 800),
        (225, 8, CALIBRATION_CODE_12DB - 900),
        (233, 8, 40),
        (241, 7, 10),
        (248, 7, 20),
    ];
    let mut words = [0; 8];
    for (position, width, value) in fields {
        for bit in 0..width {
            words[(position + bit) / 32] |= ((value >> bit) & 1) << ((position + bit) % 32);
        }
    }
    words
}
pub struct Sensors {
    registers: [u32; 22],
    pub input_uv: [[u32; 10]; 2],
    pub temperature_raw: u8,
}
impl Default for Sensors {
    fn default() -> Self {
        let mut registers = [0; 22];
        registers[0] = 0x20040002;
        registers[0x24 / 4] = 0x40050002;
        registers[0x14 / 4] = u32::MAX;
        registers[0x38 / 4] = u32::MAX;
        registers[0x50 / 4] = (6 << 14) | (1 << 12);
        registers[0x54 / 4] = 1 << 14;
        Self {
            registers,
            input_uv: [[0; 10]; 2],
            temperature_raw: 0x80,
        }
    }
}
impl Device for Sensors {
    fn read(&mut self, offset: u32, width: u8, _now: u64) -> Option<u32> {
        if width != 4 || offset & 3 != 0 {
            return None;
        }
        if offset == 0x50 {
            let control = self.registers[0x50 / 4];
            let ready = u32::from(control & (1 << 24) != 0) << 8;
            return Some((control & !0x1ff) | ready | u32::from(self.temperature_raw));
        }
        self.registers.get((offset / 4) as usize).copied()
    }
    fn write(&mut self, offset: u32, width: u8, value: u32, _now: u64) -> bool {
        if width != 4 || offset & 3 != 0 || offset > 0x54 {
            return false;
        }
        if matches!(offset, 0xc | 0x30) {
            let unit = usize::from(offset == 0x30);
            let previous = self.registers[offset as usize / 4];
            self.registers[offset as usize / 4] = (value & 0xfffe0000) | (previous & 0x1ffff);
            if value & (1 << 17) != 0 {
                let pads = (value >> 19) & 0x3ff;
                let channel = pads.trailing_zeros() as usize;
                let code = if channel < 10 {
                    let attenuation = (self.registers[if unit == 0 { 0x14 / 4 } else { 0x38 / 4 }]
                        >> (channel * 2))
                        & 3;
                    sample(self.input_uv[unit][channel], attenuation as usize)
                } else {
                    0
                };
                self.registers[offset as usize / 4] = (value & 0xfffe0000) | (1 << 16) | code;
            }
        } else if !matches!(offset, 4 | 0x28) {
            self.registers[offset as usize / 4] = value;
        }
        true
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn temperature_conversion_publishes_ready_and_raw_data() {
        let mut sensor = Sensors::default();
        assert_eq!(sensor.read(0x50, 4, 0).unwrap() & (1 << 8), 0);
        sensor.temperature_raw = 137;
        sensor.write(0x50, 4, (1 << 24) | (1 << 22) | 0x1ff, 0);
        assert_eq!(sensor.read(0x50, 4, 0).unwrap() & 0x1ff, (1 << 8) | 137);
        sensor.write(0x50, 4, 1 << 22, 0);
        assert_eq!(sensor.read(0x50, 4, 0).unwrap() & (1 << 8), 0);
    }
    #[test]
    fn adc_pad_selection_attenuation_and_done_flag() {
        let mut adc = Sensors::default();
        adc.input_uv[0][2] = 1_000_000;
        adc.write(0xc, 4, (1 << 17) | (1 << 21), 0);
        assert_eq!(adc.read(0xc, 4, 0).unwrap() & 0x1ffff, (1 << 16) | 1189);
        adc.write(0x14, 4, 0, 0);
        adc.write(0xc, 4, (1 << 17) | (1 << 21), 0);
        assert_eq!(adc.read(0xc, 4, 0).unwrap() & 0xffff, 4095);
        adc.input_uv[0][2] = 475_000;
        adc.write(0xc, 4, (1 << 17) | (1 << 21), 0);
        assert_eq!(adc.read(0xc, 4, 0).unwrap() & 0xffff, 2047);
        adc.input_uv[0][2] = u32::MAX;
        adc.write(0xc, 4, (1 << 17) | (1 << 21), 0);
        assert_eq!(adc.read(0xc, 4, 0).unwrap() & 0xffff, 4095);
    }
    #[test]
    fn calibration_reads_back_as_the_firmware_decodes_it() {
        let words = calibration_efuse();
        let field = |position: usize| (words[position / 32] >> (position % 32)) & 0xff;
        assert_eq!(words[4], 1);
        let atten3 = (words[7] >> 1 & 0xff) + 900;
        assert_eq!(atten3, CALIBRATION_CODE_12DB);
        let atten2 = ((words[6] >> 25 & 0x7f) | (words[7] & 1) << 7) + atten3 + 800;
        assert_eq!(atten2, sample(850_000, 2));
        let atten1 = field(209) + atten2 + 700;
        assert_eq!(atten1, sample(850_000, 1));
        assert_eq!(field(201) + atten1 + 800, sample(850_000, 0));
    }
}
