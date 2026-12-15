import type { DataInput, DataProviderPlugin } from '@tradejs/types';
import * as plugin from '@tradejs/plugin-defillama';

plugin satisfies DataProviderPlugin;
plugin.observeInputs satisfies readonly DataInput[];

declare const gate: ReturnType<typeof plugin.createGateBinding>;
gate.dataInputs satisfies readonly DataInput[];
gate.requirements satisfies readonly import('@tradejs/types').DataRequirement[];
