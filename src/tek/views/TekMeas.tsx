import { channelReadouts } from '../../views/ChannelReadouts';
import { scopeData } from '../io';
import { useTek } from '../store';

export const { Rows: TekMeasRows, Button: TekMeasureButton, Picker: TekMeasPicker } = channelReadouts(useTek, useTek.getState, scopeData);
