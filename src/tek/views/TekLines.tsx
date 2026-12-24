// The digital lines' readouts of the Tektronix scope's capture (../../views/LineTable.tsx).
import { t } from '../../i18n';
import { measureLines } from '../../lineMeas';
import { LineTable } from '../../views/LineTable';
import { useLook } from '../../views/useLook';
import { scopeData } from '../io';
import { lineName } from '../model';
import { useTek } from '../store';

export function TekLineRows() {
  return useTek((s) => s.scope.dig.on.some(Boolean)) ? <Rows /> : null;
}
function Rows() {
  const dig = useTek((s) => s.scope.dig), run = useTek((s) => s.scope.run !== 'STOP'), lg = scopeData.logic;
  useTek((s) => (run ? -1 : s.frameSeq));
  useLook(run);
  return <LineTable rows={lg ? measureLines(lg).filter((m) => dig.on[m.line]) : []} label={(k) => lineName(dig, k)}
    hint={t('A longer record or a shorter time/div helps.')} />;
}
