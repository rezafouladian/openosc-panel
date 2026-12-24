import { channelReadouts } from '../../views/ChannelReadouts';
import { scopeData } from '../io';
import { useVb } from '../store';

export const { Rows: VbMeasRows, Button: VbMeasureButton, Picker: VbMeasPicker } = channelReadouts(useVb, useVb.getState, scopeData);
