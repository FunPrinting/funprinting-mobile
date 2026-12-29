import { useState } from 'react';
import { Alert, View } from 'react-native';
import { ReasonModal } from '@/partner/components/ReasonModal';
import { Button } from '@/shared/components/ui';
import { jobTools, type ToolJob, type ToolOrder } from '@/partner/lib/jobLogic';
import type { JobToolAction } from '@/partner/lib/partnerApi';
import { runJobTool } from '@/partner/lib/partnerClient';
import { space } from '@/shared/theme';

/**
 * Retry / Cancel & refund / Mark handled for a failed or flagged job, Print again for a
 * printed one. Shows nothing when no tool applies.
 */
export function JobTools({
  jobId,
  job,
  order,
  label,
  paymentMethod,
  onDone,
}: {
  jobId: string;
  job: ToolJob;
  order?: ToolOrder;
  /** "#123" for titles */
  label: string;
  paymentMethod?: string;
  onDone?: () => void;
}) {
  const tools = jobTools(job, order);
  const [busy, setBusy] = useState<JobToolAction['action'] | null>(null);
  const [asking, setAsking] = useState<'cancel' | 'reprint' | null>(null);
  const [error, setError] = useState<string>();
  if (!tools.retry && !tools.cancel && !tools.dismiss && !tools.reprint) return null;

  const run = async (action: JobToolAction, inModal = false) => {
    setBusy(action.action);
    setError(undefined);
    const result = await runJobTool(jobId, action);
    setBusy(null);
    if (!result.ok) {
      if (inModal) setError(result.error);
      else Alert.alert('Could not update the job', result.error);
      return;
    }
    setAsking(null);
    if (action.action === 'cancel') {
      const refund = result.refundPending
        ? 'The refund to the customer is being processed.'
        : result.refundId
          ? 'The customer has been refunded.'
          : paymentMethod === 'cod'
            ? 'No cash was taken, so there is nothing to refund.'
            : '';
      Alert.alert(`Order ${label} cancelled`, refund || 'The customer has been told.');
    } else if (action.action === 'reprint') {
      Alert.alert(`Printing ${label} again`, 'It is back in your print queue. A print station or your desktop app prints it next.');
    }
    onDone?.();
  };

  const ask = (what: 'cancel' | 'reprint') => {
    setError(undefined);
    setAsking(what);
  };

  const cancelMessage =
    paymentMethod === 'cod'
      ? 'This Cash on Pickup order is cancelled; no money was taken. The customer sees your reason.'
      : paymentMethod === 'online'
        ? 'The customer paid online and is refunded automatically. They see your reason.'
        : 'Online payments are refunded to the customer automatically; Cash on Pickup orders are just cancelled. The customer sees your reason.';

  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {tools.retry ? <Button title="Retry" onPress={() => run({ action: 'retry' })} loading={busy === 'retry'} disabled={Boolean(busy)} style={{ flexGrow: 1 }} /> : null}
        {tools.reprint ? <Button title="Print again" variant="secondary" onPress={() => ask('reprint')} disabled={Boolean(busy)} style={{ flexGrow: 1 }} /> : null}
        {tools.dismiss ? <Button title="Mark handled" variant="secondary" onPress={() => run({ action: 'dismiss_attention' })} loading={busy === 'dismiss_attention'} disabled={Boolean(busy)} style={{ flexGrow: 1 }} /> : null}
        {tools.cancel ? <Button title="Cancel & refund" variant="destructive" onPress={() => ask('cancel')} disabled={Boolean(busy)} style={{ flexGrow: 1 }} /> : null}
      </View>
      <ReasonModal
        key={`cancel-${jobId}-${asking === 'cancel'}`}
        visible={asking === 'cancel'}
        title={`Cancel order ${label}?`}
        message={cancelMessage}
        label="Reason"
        placeholder="e.g. Printer broken today"
        confirmTitle="Cancel order"
        destructive
        required
        busy={busy === 'cancel'}
        error={error}
        onSubmit={(reason) => run({ action: 'cancel', reason }, true)}
        onClose={() => setAsking(null)}
      />
      <ReasonModal
        key={`reprint-${jobId}-${asking === 'reprint'}`}
        visible={asking === 'reprint'}
        title={`Print ${label} again?`}
        message="It goes back to your print queue and prints once more. The customer is not charged again."
        label="Why (optional)"
        placeholder="e.g. Paper jam"
        confirmTitle="Print again"
        busy={busy === 'reprint'}
        error={error}
        onSubmit={(reason) => run({ action: 'reprint', ...(reason ? { reason } : {}) }, true)}
        onClose={() => setAsking(null)}
      />
    </>
  );
}
