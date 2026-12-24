// The simulated Tektronix scope's serial buses B1 and B2 and the A trigger's conditions on them (scripts/tek-fake.mts),
// as the MDO3104 keeps them (fw 1.31, 2026-12-24): a value has as many bits as its field, a shorter one is filled up with
// X on the left, a longer one keeps its last bits, one with another character is all X; sizes, rates and times are kept
// to their limits without an event; SPI's condition follows its framing, and one the framing has not is refused (221).
// The trigger fires whatever is set, as the other types do.
type Row = [RegExp, ((m: RegExpExecArray) => string) | null, ((m: RegExpExecArray, arg: string) => void) | null];
type Env = { header: (path: string) => RegExp; f: (v: number) => string; event: (code: number, text: string) => void; long: () => boolean };

const QUAL = ['LESSthan', 'MOREthan', 'EQual', 'UNEQual', 'LESSEQual', 'MOREEQual'], MATCH = ['IDentifier', 'DATA', 'IDANDDATA'];
const SOURCE = ['CH1', 'CH2', 'CH3', 'CH4', ...Array.from({ length: 16 }, (_, k) => `D${k}`)], POL = ['NORMal', 'INVerted'];
// The words of each setting, the first the power-on one; paths as in the manual, @ the trigger's (TRIGger:A:BUS:B<n>).
const WORDS: Record<string, string[]> = {
  TYPe: ['I2C', 'SPI', 'CAN', 'RS232C', 'LIN', 'PARallel', 'USB', 'ETHERnet', 'FLEXRAY', 'AUDio', 'MIL1553B'],
  'RS232C:RX:SOUrce': [...SOURCE, 'OFF'], 'RS232C:TX:SOUrce': ['OFF', ...SOURCE], 'RS232C:PARity': ['NONe', 'EVEN', 'ODD'], 'RS232C:POLarity': ['NORMal', 'INVERTed'], 'RS232C:DELIMiter': ['LF', 'NULl', 'CR', 'SPace', 'XFF'],
  '@RS232C:CONDition': ['TXSTArt', 'RXSTArt', 'TXDATA', 'RXDATA', 'TXENDPacket', 'RXENDPacket'],
  'LIN:SOUrce': SOURCE, 'LIN:STANDard': ['V2X', 'V1X', 'MIXed'], 'LIN:POLarity': POL, 'LIN:IDFORmat': ['NOPARity', 'PARity'],
  '@LIN:CONDition': ['SYNCField', ...MATCH, 'WAKEup', 'SLEEP', 'ERROR'], '@LIN:DATa:QUALifier': ['EQual', ...QUAL, 'INrange', 'OUTrange'], '@LIN:ERRTYPE': ['SYNC', 'PARity', 'CHecksum'],
  'CAN:SOUrce': SOURCE, 'CAN:PRObe': ['CANL', 'CANH', 'RX', 'TX', 'DIFFerential'],
  '@CAN:CONDition': ['SOF', 'FRAMEtype', ...MATCH, 'EOF', 'ACKMISS', 'ERROR'], '@CAN:FRAMEtype': ['DATa', 'REMote', 'ERRor', 'OVERLoad'], '@CAN:IDentifier:MODe': ['STandard', 'EXTended'],
  '@CAN:DATa:QUALifier': ['EQual', ...QUAL], '@CAN:DATa:DIRection': ['NOCARE', 'READ', 'WRITE'],
  'I2C:CLOCk:SOUrce': SOURCE, 'I2C:DATa:SOUrce': ['CH2', ...SOURCE],
  '@I2C:CONDition': ['STARt', 'STOP', 'REPEATstart', 'ACKMISS', 'ADDRess', 'DATA', 'ADDRANDDATA'], '@I2C:ADDRess:MODe': ['ADDR7', 'ADDR10'], '@I2C:DATa:DIRection': ['NOCARE', 'READ', 'WRITE'],
  'SPI:CLOCk:SOUrce': SOURCE, 'SPI:DATa:OUT:SOUrce': ['CH2', ...SOURCE, 'OFF'], 'SPI:DATa:IN:SOUrce': ['CH3', ...SOURCE, 'OFF'], 'SPI:SELect:SOUrce': ['CH3', ...SOURCE], 'SPI:FRAMING': ['SS', 'IDLEtime'],
  'SPI:BITOrder': ['MSB', 'LSB'], 'SPI:CLOCk:POLarity': ['RISe', 'FALL'], 'SPI:SELect:POLarity': ['LOW', 'HIGH'], 'SPI:DATa:OUT:POLarity': ['HIGH', 'LOW'],
  '@SPI:CONDition': ['SS', 'STARTofframe', 'MISO', 'MOSI', 'MISOMOSI'],
};
// Numbers: power-on, lowest, highest, step.
const NUMBERS: Record<string, [number, number, number, number]> = {
  'RS232C:BITRate': [9600, 50, 10e6, 1], 'RS232C:DATABits': [8, 7, 9, 1], 'LIN:BITRate': [19_200, 800, 100e3, 10], 'CAN:BITRate': [500e3, 10e3, 1e6, 10], 'CAN:SAMPLEpoint': [50, 5, 95, 1],
  'SPI:IDLETime': [5e-6, 10e-9, 1e-3, 1e-9], 'SPI:DATa:SIZe': [8, 4, 32, 1],
  '@RS232C:RX:DATa:SIZe': [1, 1, 10, 1], '@LIN:DATa:SIZe': [1, 1, 8, 1], '@CAN:DATa:SIZe': [1, 1, 8, 1], '@I2C:DATa:SIZe': [1, 1, 5, 1], '@SPI:DATa:SIZe': [1, 1, 16, 1],
};
const short = (w: string) => w.replace(/[a-z].*$/, '');

class FakeBus {
  word: Record<string, string> = Object.fromEntries(Object.entries(WORDS).map(([p, w]) => [p, w[0]]));
  num: Record<string, number> = Object.fromEntries(Object.entries(NUMBERS).map(([p, v]) => [p, v[0]]));
  bitsSet: Record<string, string> = {}; // values as last sent
  // The bits a value has now.
  static values: Record<string, (b: FakeBus) => number> = {
    '@RS232C:RX:DATa:VALue': (b) => b.num['RS232C:DATABits'] * b.num['@RS232C:RX:DATa:SIZe'],
    '@LIN:IDentifier:VALue': () => 6, '@LIN:DATa:VALue': (b) => 8 * b.num['@LIN:DATa:SIZe'], '@LIN:DATa:HIVALue': (b) => 8 * b.num['@LIN:DATa:SIZe'],
    '@CAN:IDentifier:VALue': (b) => (b.word['@CAN:IDentifier:MODe'] === 'EXTended' ? 29 : 11), '@CAN:DATa:VALue': (b) => 8 * b.num['@CAN:DATa:SIZe'],
    '@I2C:ADDRess:VALue': (b) => (b.word['@I2C:ADDRess:MODe'] === 'ADDR10' ? 10 : 7), '@I2C:DATa:VALue': (b) => 8 * b.num['@I2C:DATa:SIZe'],
    '@SPI:DATa:OUT:VALue': (b) => b.num['SPI:DATa:SIZe'] * b.num['@SPI:DATa:SIZe'],
  };
  value(path: string) { const n = FakeBus.values[path](this); return (this.bitsSet[path] ?? '').padStart(n, 'X').slice(-n); }
}

export class FakeBusTrig {
  source = 'B1';
  b = [new FakeBus(), new FakeBus()];

  // serial: a serial option is there; without one only a parallel bus, and nothing else is answered.
  table({ header, f, event, long }: Env, serial: boolean): Row[] {
    if (!serial) return [[header('TRIGger:A:BUS:SOUrce'), () => 'B1', null], [/^BUS:B[12]:TYP(?:E)?$/, () => (long() ? 'PARALLEL' : 'PAR'), null]];
    const say = (w: string) => (long() ? w.toUpperCase() : short(w));
    const at = (n: number, path: string) => header(path.startsWith('@') ? `TRIGger:A:BUS:B${n}:${path.slice(1)}` : `BUS:B${n}:${path}`);
    const rows = this.b.flatMap((b, i): Row[] => [
      ...Object.entries(WORDS).map(([path, words]): Row => [at(i + 1, path), () => say(b.word[path]), (_m, a) => {
        const u = a.toUpperCase(), w = words.find((x) => x.toUpperCase().startsWith(u) && u.startsWith(short(x)));
        if (!w) return event(141, `Invalid character data; ${path} ${a}`);
        const idle = b.word['SPI:FRAMING'] === 'IDLEtime';
        if (path === '@SPI:CONDition' && w === (idle ? 'SS' : 'STARTofframe')) return event(221, `Settings conflict; ${path} ${a}`);
        // Live: a condition of SPI's is refused while the bus is another kind, a parity with 9 data bits.
        if (path === '@SPI:CONDition' && b.word.TYPe !== 'SPI') return event(221, `Settings conflict; ${path} ${a}`);
        if (path === 'RS232C:PARity' && w !== 'NONe' && b.num['RS232C:DATABits'] === 9) return event(221, `Settings conflict; ${path} ${a}`);
        b.word[path] = w;
        if (path === 'SPI:FRAMING' && /^S/.test(b.word['@SPI:CONDition'])) b.word['@SPI:CONDition'] = w === 'SS' ? 'SS' : 'STARTofframe';
      }]),
      ...Object.entries(NUMBERS).map(([path, [, lo, hi, step]]): Row => [at(i + 1, path), () => f(b.num[path]), (_m, a) => {
        const most = path === '@SPI:DATa:SIZe' ? Math.floor(128 / b.num['SPI:DATa:SIZe']) : hi;
        b.num[path] = +(Math.round(Math.min(hi, most, Math.max(lo, +a)) / step) * step).toPrecision(9);
        if (path === 'RS232C:DATABits' && b.num[path] === 9) b.word['RS232C:PARity'] = 'NONe';
      }]),
      ...Object.keys(FakeBus.values).map((path): Row => [at(i + 1, path), () => `"${b.value(path)}"`, (_m, a) => { const v = a.replaceAll('"', ''); b.bitsSet[path] = /^[01X]*$/i.test(v) ? v.toUpperCase() : ''; }]),
      [at(i + 1, 'I2C:ADDRess:RWINClude'), () => '0', () => {}],
    ]);
    return [...rows, [header('TRIGger:A:BUS:SOUrce'), () => this.source, (_m, a) => { if (/^B[12]$/i.test(a)) this.source = a.toUpperCase(); else event(141, `Invalid character data; TRIGger:A:BUS:SOUrce ${a}`); }]];
  }
}
