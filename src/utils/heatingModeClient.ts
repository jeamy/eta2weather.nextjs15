import { API } from '@/constants/apiPaths';
import { ETA_MODE_BUTTONS, EtaModeButton } from '@/reader/functions/types-constants/EtaConstants';
import { storeConfirmedHeatingMode } from '@/redux/etaSlice';
import type { AppDispatch } from '@/redux';

export async function updateHeatingMode(
  dispatch: AppDispatch,
  targetButton: EtaModeButton,
  isManual: boolean,
): Promise<void> {
  const response = await fetch(API.ETA_HEATING_MODE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetButton, isManual }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.success !== true) {
    throw new Error(`Failed to update heating mode ${targetButton}: ${result?.error || response.statusText}`);
  }
  if (result.targetButton !== targetButton || !ETA_MODE_BUTTONS.every(button =>
    typeof result.buttonIds?.[button] === 'string' && result.buttonIds[button].length > 0
  )) {
    throw new Error(`Invalid heating mode confirmation for ${targetButton}`);
  }

  // Apply to the live store, not to the render snapshot that initiated the POST.
  dispatch(storeConfirmedHeatingMode({ targetButton: result.targetButton, buttonIds: result.buttonIds }));
}
