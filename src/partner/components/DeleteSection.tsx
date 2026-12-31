import { DeleteAccountRow, DeletionHelpRow, TypedConfirm } from '@/shared/components/DangerZone';
import { Card, Section } from '@/shared/components/ui';
import { getActiveWebUrl } from '@/partner/lib/config';
import { canManage } from '@/partner/lib/team';
import { deleteAccount, deleteShop, profileStore } from '@/partner/lib/teamClient';
import { shopNameMatches } from '@/shared/lib/accountDeletion';
import { useStore } from '@/shared/store';
const SHOP_EXPLANATION = [
  'Your shop closes for good: customers can no longer find it or order, and your QR codes stop working.',
  'Past orders are kept, anonymised, for tax records.',
  'Your account stays as a customer account. Team members lose access to the shop.',
  'You can’t delete the shop while orders are in progress.',
];
const OWNER_ACCOUNT_EXPLANATION = [
  'Deletes your sign-in, your shop and your personal details. Your QR codes stop working.',
  'Past orders are kept, anonymised, for tax records. This can’t be undone.',
];
const MEMBER_ACCOUNT_EXPLANATION = [
  'Deletes your sign-in and personal details, and removes you from this shop’s team. The shop itself stays.',
  'Past orders are kept, anonymised, for tax records. This can’t be undone.',
];
/**
 * Settings → Delete: "Delete shop" (owner; type the shop name) and "Delete my account" (everyone; type DELETE).
 * Both sign this phone out on success; the sign-in screen shows what happened.
 */
export function DeleteSection() {
  const { loaded, role, businessName } = useStore(profileStore);
  if (!loaded) return null;
  const owner = canManage(role);
  return (
    <Section title="Delete" footer="Deleting can’t be undone.">
      <Card>
        {owner && businessName ? (
          <TypedConfirm
            first
            title="Delete shop"
            explanation={SHOP_EXPLANATION}
            prompt={`Type the shop name (${businessName}) to confirm`}
            placeholder={businessName}
            matches={(typed) => shopNameMatches(typed, businessName)}
            actionTitle="Delete shop"
            onConfirm={() => deleteShop(businessName)}
          />
        ) : null}
        <DeleteAccountRow first={!(owner && businessName)} explanation={owner ? OWNER_ACCOUNT_EXPLANATION : MEMBER_ACCOUNT_EXPLANATION} onDelete={deleteAccount} />
        <DeletionHelpRow webBase={getActiveWebUrl()} />
      </Card>
    </Section>
  );
}
