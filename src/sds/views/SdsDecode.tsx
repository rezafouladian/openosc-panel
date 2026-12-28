// The SDS panel's bus decoding (../bus.ts): the shared views (views/SerialDecode.tsx) on its channels.
import { serialViews } from '../../views/SerialDecode';
import { channelNames } from '../bus';
import { sdsData } from '../io';
import { DIVS_X, viewWindow } from '../model';
import { setSdsBus, useSds } from '../store';

export const sdsDecode = serialViews({ use: useSds, decoded: () => sdsData.decoded, setBus: setSdsBus, names: () => channelNames, win: (s) => viewWindow(s.scope, s.zoom), divs: DIVS_X });
