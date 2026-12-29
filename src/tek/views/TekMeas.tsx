import { channelReadouts } from '../../views/ChannelReadouts';
import { scopeData } from '../io';
import { useTek } from '../store';
import { tekMath } from './TekMath';

export const { Rows: TekMeasRows, Button: TekMeasureButton, Picker: TekMeasPicker } = channelReadouts(useTek, useTek.getState, scopeData, tekMath, (s) => s.scope.ch.map((c) => c.label));
