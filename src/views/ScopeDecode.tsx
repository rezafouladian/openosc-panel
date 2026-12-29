// The Scope's Decoder workspace: the meter's protocol decoder set up from here (FW.v022) and its events,
// with the capture controls and no trace (io/scope.ts decoderPass). Opening it changes nothing at the meter:
// only a protocol click switches the decoder on; Off, or leaving the workspace, switches it off.
import { clsx } from 'clsx';
import { Download, Keyboard } from 'lucide-react';
import { useState } from 'react';
import { DEC_FIELDS, DEC_GROUPS, decDetails, decFields, decLevelCh, decMatch, decProtocol, decRefusal, eventValue, asciiText, ws2812Led, type DecEvent, type DecField, type DecKey, type DecRes } from '../decoder';
import type { Unit } from '../device';
import { decFieldOptions, decoderOffText, decoderSetup, decProtocolChoices, useDevice, type Device } from './screens';
import { fmtDuration, fmtTime, parseSI } from '../format';
import * as io from '../io';
import { useDev, type State } from '../store';
import type { DecLogStatus } from '../declog';
import { Btn, CH_COLOR, Panel, Refusal, Row, Seg, Select, SIDE, SiField, SPLIT, Toggle, useToast } from '../ui';
import { CAPTURE_KEYS_HELP, CaptureButtons, ChannelSwitch, Coupling, HorizontalFold, TriggerFold, useScopeKeys } from './ScopeCapture';
import { N_, t } from '../i18n';

export function ScopeDecoder() {
  const { toast, say } = useToast();
  useScopeKeys(say, false);
  const connected = useDev((s) => s.link === 'connected');
  return (
    <div className={`${SPLIT} @[77rem]/main:grid-cols-[1fr_340px]`}>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <CaptureButtons />
          {toast && <span className="text-xs text-muted">{toast}</span>}
          <span role="img" aria-label={t(CAPTURE_KEYS_HELP)} title={t(CAPTURE_KEYS_HELP)} className="ml-auto text-muted"><Keyboard size={15} /></span>
        </div>
        {connected ? <>
          <Setup />
          <Log />
          {/* A later lane (events on a time axis, high/low edges) goes here, between the setup and the table. */}
          <Events />
        </> : <Panel title={t('Decoder')}><p className="text-sm text-muted">{t('Not connected: connect a meter to read its decoder.')}</p></Panel>}
      </div>
      <aside className={`space-y-2 ${SIDE}`}>
        {([0, 1] as const).map((i) => (
          <section key={i} className="flex items-center gap-2 rounded-lg border border-border bg-panel px-3 py-2">
            <ChannelSwitch i={i} />
            <span className="text-sm font-semibold" style={{ color: CH_COLOR[i] }}>CH{i + 1}</span>
            <span className="ml-auto"><Coupling i={i} /></span>
          </section>
        ))}
        <HorizontalFold />
        <TriggerFold say={say} />
      </aside>
    </div>
  );
}

// Hex wider than 16 bytes ("XX " each) wraps as a hex dump, 16 a line; shorter stays on one line.
const HEX_LINE = 47;
const pick = (prot: string) => useDev.getState().patch('dec', { prot });

function Setup() {
  const dev = useDevice();
  const known = useDev((s) => s.decoder !== null);
  const offAtMeter = useDev((s) => s.decoder?.offAtMeter ?? false);
  const prot = useDev((s) => s.dec.prot);
  const on = useDev((s) => s.decoder?.on ?? false); // also a protocol this panel doesn't list (newer firmware)
  if (!decoderSetup(dev)) return null;
  const choices = decProtocolChoices(dev);
  return (
    <Panel
      title={t('Protocol')}
      right={(prot !== 'OFF' || on) && <Btn onClick={() => pick('OFF')} title={t("Switch the meter's decoder off (DEC:PROT OFF); it keeps the protocol and its settings")}>{t('Off')}</Btn>}
    >
      {!known ? <p className="text-sm text-muted">{t('Reading the decoder…')}</p> : (
        <div className="space-y-3">
          {offAtMeter && prot === 'OFF' && <p role="status" className="text-sm text-amber">{t('The decoder was turned off at the meter. Choose a protocol to decode again.')}</p>}
          {DEC_GROUPS.map((g) => (
            <div key={g.id} role="group" aria-label={t(g.label)}>
              <div className="mb-1 text-[11px] text-muted">{t(g.label)}</div>
              <div className="flex flex-wrap gap-1.5">
                {choices.filter((p) => p.group === g.id).map((p) => (
                  <Btn key={p.id} active={prot === p.id} disabled={!!p.off} title={p.off} onClick={() => pick(p.id)}>{p.label}</Btn>
                ))}
              </div>
            </div>
          ))}
          {prot === 'OFF'
            ? !on && <p className="text-xs text-muted">{t("Nothing is decoded until you choose a protocol: that switches the meter's decoder on. Leaving the Decoder switches it off.")}</p>
            : <Settings />}
        </div>
      )}
    </Panel>
  );
}

const UNIT: Partial<Record<DecKey, string>> = { baud: 'Bd', linBaud: 'Bd', crsfBaud: 'Bd', canRate: 'bit/s', fdRate: 'bit/s' };
const fmtOf = (f: DecField & { kind: 'int' | 'volt' | 'time' | 'pct' }, level: Unit) =>
  f.kind === 'volt' ? (v: number) => `${v.toFixed(3)} ${level}` : f.kind === 'time' ? fmtTime : f.kind === 'pct' ? (v: number) => `${v.toFixed(1)} %` : (v: number) => String(v);
const unitOf = (k: DecKey, f: DecField, level: Unit) => (f.kind === 'volt' ? level : f.kind === 'time' ? 's' : f.kind === 'pct' ? '%' : UNIT[k] ?? '');

// Only the settings in force for the protocol. Keywords are buttons or lists; a typed number is checked
// against the meter's range and step before it is sent (a refusal is said here, nothing goes out).
function Settings() {
  const dec = useDev((s) => s.dec), ch = useDev((s) => s.scope.ch);
  const levelOf = (k: DecKey) => ch[decLevelCh(k, dec)].unit;
  const dev = useDevice();
  const [note, setNote] = useState<string | null>(null);
  const crsf = !!dev.decoder?.crsfBaud, p = decProtocol(dec.prot, crsf);
  const set = (k: DecKey, v: string | number) => { setNote(null); useDev.getState().patch('dec', { [k]: v }); };
  const commit = (k: DecKey, f: DecField) => (text: string) => {
    const v = parseSI(text, unitOf(k, f, levelOf(k)));
    const why = v === null ? t('"{text}" is not a number', { text: text.trim() }) : decRefusal(k, v, useDev.getState().dec, levelOf(k));
    if (why) setNote(why);
    else set(k, v!);
  };
  return (
    <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
      {decFields(dec.prot, dec, crsf).map((k) => {
        const f: DecField = DEC_FIELDS[k], label = p?.labels?.[k] ?? f.label;
        return (
          <Row key={k} label={t(label)}>
            {f.kind === 'choice'
              ? f.options.length <= 5
                ? <Seg size="xs" value={String(dec[k])} options={[...decFieldOptions(dev, f)]} onChange={(v) => set(k, v)} />
                : <Select label={label} value={String(dec[k])} options={[...decFieldOptions(dev, f)]} onChange={(v) => set(k, v)} />
              : <SiField label={label} value={+dec[k]} fmt={fmtOf(f, levelOf(k))} onCommit={commit(k, f)}
                  className="w-28 rounded-md border border-border bg-canvas px-2 py-1 text-right font-mono text-xs tabular-nums outline-none focus:border-accent" />}
          </Row>
        );
      })}
      <Refusal text={note} className="text-xs sm:col-span-2" />
    </div>
  );
}

// The decoder log (io/declog.ts): hourly pcapng files in a picked folder, desktop Chrome/Edge only. The rules
// stand in for safeguards: a hidden or closed tab, or a sleeping PC, is the user's to avoid.
function Log() {
  const on = useDev((s) => s.decoder?.on ?? false), prot = useDev((s) => s.dec.prot), st = useDev((s) => s.decLog), last = useDev((s) => s.decLogLast);
  const [fdl, setFdl] = useState(false);
  if (!on || prot === 'OFF') return null;
  const can = io.canLog(), uartLike = io.FDL_PROTOCOLS.includes(prot);
  return (
    <Panel
      title={t('Log')}
      right={st
        ? <Btn tone="danger" onClick={() => void io.stopDecLog()}>{t('Stop')}</Btn>
        : <Btn tone="accent" disabled={!can} title={can ? t('Pick a folder: the log is written there as one pcapng file an hour') : t('Logging needs desktop Chrome or Edge (writing files to a folder)')}
            onClick={() => void io.startDecLog(fdl && uartLike)}>{t('Start log')}</Btn>}
    >
      <div className="space-y-2 text-xs">
        {uartLike && <Toggle on={st ? st.fdl : fdl} disabled={!!st} onChange={setFdl} label={t('PROFIBUS telegrams (split and check FDL frames)')} />}
        {st && <LogStatus st={st} />}
        {(st ?? last) && <Where folder={(st ?? last)!.folder} names={(st ?? last)!.names} running={!!st} />}
        <p className="text-muted">{t('Long log: keep this tab in front, PC sleep off, USB if you can. Press Stop before closing, or the last hour is lost.')}</p>
      </div>
    </Panel>
  );
}

function LogStatus({ st }: { st: DecLogStatus }) {
  const cover = st.spanUs > 0 ? `${((100 * st.coveredUs) / st.spanUs).toFixed(1)} %` : '—';
  return (
    <p className="font-mono tabular-nums">
      {fmtDuration((Date.now() - st.startedAt) / 1000)} · {t('coverage {pct}', { pct: cover })} · {t('{n} packets', { n: st.packets })}
      {st.flagged > 0 && <span className="text-amber"> · {t('{n} flagged', { n: st.flagged })}</span>}
      {' '}· {t('{n} gaps', { n: st.gaps })}{st.dropped > 0 && <span className="text-amber"> · {t('{n} dropped', { n: st.dropped })}</span>}
      {' '}· {t('{n} files, {mb} MB', { n: st.names.length, mb: (st.bytes / 1e6).toFixed(1) })}
    </p>
  );
}

// The browser gives the page the picked folder's name only, never its full path.
function Where({ folder, names, running }: { folder: string; names: string[]; running: boolean }) {
  const files = names.length > 2 ? `${names[0]} … ${names[names.length - 1]}` : names.join(', ');
  return (
    <p className="break-all">
      {running ? t('Writing to the folder "{folder}" you picked', { folder }) : t('Last log saved in the folder "{folder}" you picked', { folder })}
      {files && <>: <span className="font-mono">{files}</span></>}
    </p>
  );
}

// DEC:RES? statuses other than done (firmware decode/result.hpp, table_text.cpp).
const STATUS: Record<string, string> = {
  idle: N_('The decoder is idle.'),
  decoding: N_('Decoding…'),
  cancelled: N_('Decoding was cancelled.'),
  no_scale: N_('A source channel has no scale yet: nothing decoded.'),
  out_of_range: N_("The decoder's threshold is outside the channel's range (THR OUT on the meter)."),
  channel_off: N_('A source channel is off: switch it on at the right.'),
  unsupported: N_('The meter cannot decode this capture.'),
  timing: N_('The bit rate is out of range at this sample rate: change Time/div.'),
  ac_coupled: N_('A source channel is AC coupled: RS-485, DMX512 and Modbus RTU need DC (coupling at the right).'),
  probe_types: N_('CH1 and CH2 need the same Type, Voltage or Current: set it in Trace.'),
};

function message(d: State['decoder'], dev: Device): string | null {
  const setup = decoderSetup(dev);
  if (!d) return setup ? null : t('Reading the decoder…');
  if (!d.on) return setup ? null : decoderOffText(dev) ?? null;
  if (!d.res) return t('Waiting for a decoded capture.');
  if (d.res.status !== 'done') return STATUS[d.res.status] ? t(STATUS[d.res.status]) : t('Decoder status: {status}', { status: d.res.status });
  if (!d.table) return t('Reading the events…');
  return d.table.events.length ? null : t('No events in this capture.');
}

// shown: rows passing the filter, null when no filter is in force.
function EventsTitle({ r, shown, total }: { r: DecRes | null | undefined; shown: number | null; total: number }) {
  const counts = r && [r.lost && t('{n} lost (the meter keeps 512)', { n: r.lost }), r.dropped && t('{n} dropped', { n: r.dropped })].filter(Boolean).join(' · ');
  const n = shown === null ? t('{n} events', { n: String(r?.events) }) : t('{shown} of {total} events shown', { shown, total });
  return <>{t('Events')}{r && <span className="ml-2 font-mono text-xs font-normal text-muted">{r.protocol} · {n}{counts && <span className="text-amber"> · {counts}</span>}</span>}</>;
}

function EventRow({ e, i, prev, ids, more }: { e: DecEvent; i: number; prev: DecEvent | undefined; ids: boolean; more: boolean }) {
  const ws = ws2812Led(e), value = eventValue(e), dt = e.start - (prev?.start ?? NaN);
  return (
    <tr className="border-t border-border/50">
      <td className="pr-3 text-muted">{i}</td>
      <td className="whitespace-nowrap pr-3">{Number.isFinite(e.start) ? fmtTime(e.start) : ''}</td>
      <td className="whitespace-nowrap pr-3 text-muted">{Number.isFinite(dt) ? fmtTime(dt) : ''}</td>
      <td className="pr-3">{e.kind}</td>
      {ids && <td className="pr-3" title={ws ? t('LED number') : undefined}>{ws ? ws.led : e.id}</td>}
      {ws ? (
        <td className="whitespace-nowrap pr-3" title={t('G R B as sent: {hex}', { hex: e.hex })}>
          <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm border border-border align-[-1px]" style={{ background: ws.rgb }} />{ws.rgb}
        </td>
      ) : <td className={clsx('pr-3', (value ?? e.hex).length > HEX_LINE ? 'min-w-[47ch]' : 'whitespace-nowrap')} title={value !== null ? t('As sent: {hex}', { hex: e.hex }) : undefined}>{value ?? e.hex}</td>}
      <td className="whitespace-pre pr-3">{e.ascii}</td>
      <td className="pr-3 text-amber">{e.flags}</td>
      {more && <td className="text-muted">{decDetails(e.extra)}</td>}
    </tr>
  );
}

function EventTable({ rows, events }: { rows: Rows; events: DecEvent[] }) {
  const ids = events.some((e) => e.id); // I2C address, CAN ID, Modbus address…: only when there are any
  const more = events.some((e) => Object.keys(e.extra).length);
  return (
    <div className="max-h-96 overflow-auto">
      <table className="font-mono text-xs">
        <thead className="sticky top-0 bg-panel text-left text-muted">
          <tr>
            <th className="pr-3 font-normal">#</th><th className="pr-3 font-normal">{t('Start')}</th><th className="pr-3 font-normal">Δt</th><th className="pr-3 font-normal">{t('Kind')}</th>
            {ids && <th className="pr-3 font-normal">ID</th>}<th className="pr-3 font-normal">Hex</th><th className="pr-3 font-normal">ASCII</th>
            <th className="pr-3 font-normal">{t('Flags')}</th>{more && <th className="font-normal">{t('Details')}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(([e, i]) => <EventRow key={i} e={e} i={i} prev={events[i - 1]} ids={ids} more={more} />)}
        </tbody>
      </table>
    </div>
  );
}

type Rows = (readonly [DecEvent, number])[];
function EventList({ rows, events, asText }: { rows: Rows; events: DecEvent[]; asText: boolean }) {
  if (!rows.length) return <p className="text-sm text-muted">{t('No event matches the filter.')}</p>;
  if (!asText) return <EventTable rows={rows} events={events} />;
  // One click selects it all (select-all): navigator.clipboard doesn't exist on the module's http page.
  return <pre className="max-h-96 select-all overflow-auto whitespace-pre-wrap break-all rounded border border-border bg-canvas p-2 font-mono text-xs">{asciiText(rows.map(([e]) => e.ascii))}</pre>;
}

function Events() {
  const d = useDev((s) => s.decoder);
  const dev = useDevice(), setup = decoderSetup(dev);
  const [text, setText] = useState('');
  const [flagged, setFlagged] = useState(false);
  const [asText, setAsText] = useState(false);
  if (setup && !d?.on) return null; // the protocol list says it
  const r = d?.res, msg = message(d, dev), events = d?.table?.events ?? [];
  const filtering = flagged || text.trim() !== '';
  // ≤ 512 events: filtering on each render is cheap. The index is the result's, so a row keeps its number.
  const rows = events.map((e, i) => [e, i] as const).filter(([e]) => decMatch(e, text, flagged));
  const ascii = events.some((e) => e.ascii), textView = ascii && asText;
  return (
    <Panel
      title={<EventsTitle r={r} shown={filtering ? rows.length : null} total={events.length} />}
      right={!msg && <Btn title={t("Save these events as the meter's CSV")} onClick={io.exportDecCsv}><Download size={13} /> CSV</Btn>}
    >
      {msg ? <p className="text-sm text-muted">{msg}</p> : <>
        <div className="mb-2 flex flex-wrap items-center gap-4">
          <input
            type="search"
            value={text}
            onChange={(ev) => setText(ev.target.value)}
            placeholder={t('Filter: byte, text, ID, kind, flag…')}
            aria-label={t('Filter events')}
            className="w-64 rounded-md border border-border bg-canvas px-2 py-1 font-mono text-xs text-fg"
          />
          <Toggle on={flagged} onChange={setFlagged} label={t('Flagged only')} />
          {ascii && <Seg size="xs" value={textView ? 'text' : 'table'} options={[{ id: 'table', label: t('Table') }, { id: 'text', label: t('Text') }]} onChange={(v) => setAsText(v === 'text')} />}
        </div>
        <EventList rows={rows} events={events} asText={textView} />
      </>}
    </Panel>
  );
}
