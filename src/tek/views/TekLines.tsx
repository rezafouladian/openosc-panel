// The digital lines' readouts of the Tektronix scope's capture (../../views/LineTable.tsx).
import { useShallow } from 'zustand/react/shallow';
import { t } from '../../i18n';
import { LineTable } from '../../views/LineTable';
import { useLook } from '../../views/useLook';
import { scopeData } from '../io';
import { drawnLines } from '../lines';
import { lineName } from '../model';
import { useTek } from '../store';

// The lines the lanes show, from the top (../lines.ts).
export const useDrawnLines = () => useTek(useShallow(drawnLines));

export function TekLineRows() {
  return useDrawnLines().length ? <Rows /> : null;
}
function Rows() {
  const dig = useTek((s) => s.scope.dig), drawn = useDrawnLines(), run = useTek((s) => s.scope.run !== 'STOP');
  useTek((s) => (run ? -1 : s.frameSeq));
  useLook(run);
  return <LineTable lg={scopeData.logic} drawn={drawn} label={(k) => lineName(dig, k)}
    hint={t('A longer record or a shorter time/div helps.')} />;
}
