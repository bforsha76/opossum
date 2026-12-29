import "server-only";
import {commandCenterPreviewTarget} from "./previewTarget";
import type {PreviewEnvironment} from "./previewTarget";
/** Server-only gate. Production remains disabled. */
export function commandCenterPreviewEnabled(env:PreviewEnvironment):boolean{return commandCenterPreviewTarget(env)!==null;}
