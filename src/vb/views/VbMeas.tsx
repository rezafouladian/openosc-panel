import { channelReadouts } from '../../views/ChannelReadouts';
import { scopeData } from '../io';
import { useVb } from '../store';
import { vbMath } from './VbMath';

export const { Rows: VbMeasRows, Button: VbMeasureButton, Picker: VbMeasPicker } = channelReadouts(useVb, useVb.getState, scopeData, vbMath, (s) => s.chNames);
