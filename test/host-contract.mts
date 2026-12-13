import type { DataInput, DataProviderPlugin } from '@tradejs/types';
import * as plugin from '@tradejs/plugin-defillama';

plugin satisfies DataProviderPlugin;
plugin.observeInputs satisfies readonly DataInput[];
