import "server-only";
import {disposableCommandCenterTarget,commandCenterPreviewTarget} from "../commandCenter/previewTarget";
import type {PreviewEnvironment} from "../commandCenter/previewTarget";

export type ActivationEnvironment=PreviewEnvironment & Readonly<{OPOSSUM_AI_ACTIVATION_READINESS?:string}>;
/** A separate opt-in is required, on the existing verified disposable application guard.
 * Neither the ordinary migration-test database nor the retained AIO12E ledger is eligible.
 * Readiness is deliberately not execution permission. */
export function activationReadinessTarget(env:ActivationEnvironment):string|null{
 if(env.OPOSSUM_AI_ACTIVATION_READINESS!=="1")return null;
 const target=disposableCommandCenterTarget(env);
 return target&&commandCenterPreviewTarget(env)===target?target:null;
}
