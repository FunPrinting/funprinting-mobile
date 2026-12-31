import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { FieldError } from '@/partner/components/FieldError';
import { signedInEmail } from '@/partner/lib/session';
import { canManage, checkAddMember, inviteSentMessage, inviteStatusLabel, normalizeEmail, TEAM_EXPLANATION, teamCountLabel, teamFull, validEmail } from '@/partner/lib/team';
import { inviteMember, leaveShop, loadTeam, profileStore, removeMember, teamStore } from '@/partner/lib/teamClient';
import { Banner, Body, Button, Card, Field, Icon, Row, Section } from '@/shared/components/ui';
import { useStore } from '@/shared/store';
import { space, useTheme } from '@/shared/theme';
/**
 * Settings → Team. Owner: the owner row, members with remove, invite by email, pending invitations with Resend and
 * Cancel, "x of 5" (members + pending invitations).
 * Member: the same list read-only, and "Leave this shop" (then this phone signs out).
 */
export function TeamSection() {
  const { colors } = useTheme();
  const { team, error } = useStore(teamStore);
  const { role } = useStore(profileStore);
  const [email, setEmail] = useState('');
  const [addError, setAddError] = useState<string>();
  const [sent, setSent] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [ownEmail, setOwnEmail] = useState('');
  useFocusEffect(
    useCallback(() => {
      void loadTeam();
    }, [])
  );
  if (!team) {
    // Before the first answer, or an older server without teams (no role either): show nothing
    if (!error || !role) return null;
    return (
      <Section title="Team">
        <Card>
          <Body tone="tertiary">{error}</Body>
        </Card>
      </Section>
    );
  }
  const owner = canManage(team.role ?? role);
  const add = async () => {
    const check = checkAddMember(email, team);
    setSent(undefined);
    if (!check.ok) {
      setAddError(check.message);
      return;
    }
    setBusy('add');
    const r = await inviteMember(check.email);
    setBusy(null);
    if (!r.ok) setAddError(r.message);
    else {
      setEmail('');
      setSent(inviteSentMessage(check.email, r.status));
    }
  };
  const resend = async (inviteEmail: string) => {
    setSent(undefined);
    setBusy(`resend:${inviteEmail}`);
    const r = await inviteMember(inviteEmail);
    setBusy(null);
    if (!r.ok) Alert.alert('Could not resend the invitation', r.message);
    else setSent(inviteSentMessage(inviteEmail, r.status));
  };
  const cancelInvite = (inviteEmail: string) =>
    Alert.alert('Cancel this invitation?', `The link sent to ${inviteEmail} stops working.`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Cancel invitation',
        style: 'destructive',
        onPress: async () => {
          setSent(undefined);
          setBusy(`cancel:${inviteEmail}`);
          const r = await removeMember(inviteEmail);
          setBusy(null);
          if (!r.ok) Alert.alert('Could not cancel the invitation', r.message);
        },
      },
    ]);
  const remove = (memberEmail: string) =>
    Alert.alert('Remove from your team?', `${memberEmail} is signed out of your shop straight away.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setBusy(memberEmail);
          const r = await removeMember(memberEmail);
          setBusy(null);
          if (!r.ok) Alert.alert('Could not remove', r.message);
        },
      },
    ]);
  const known = signedInEmail();
  const leave = (me: string) =>
    Alert.alert('Leave this shop?', 'You will no longer see its orders or messages, and this phone signs out.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: async () => {
          setBusy('leave');
          const r = await leaveShop(normalizeEmail(me));
          setBusy(null);
          if (!r.ok) Alert.alert('Could not leave the shop', r.code === 'owner_only' || r.code === 'not_member' ? 'Check that this is the email you signed in with.' : r.message);
        },
      },
    ]);
  return (
    <Section title={`Team · ${teamCountLabel(team)}`} footer={TEAM_EXPLANATION}>
      <Card>
        <Row first title={team.owner.name || team.owner.email || 'Owner'} subtitle={team.owner.name && team.owner.email ? `${team.owner.email} · Owner` : 'Owner'} icon={{ ios: 'person.crop.circle.fill', android: 'account_circle' }} />
        {team.members.map((m) => (
          <Row
            key={m.email}
            title={m.email}
            subtitle={m.addedAt ? `Added ${new Date(m.addedAt).toLocaleDateString()}` : undefined}
            icon={{ ios: 'person.crop.circle', android: 'person' }}
            right={
              owner ? (
                <Pressable
                  onPress={() => remove(m.email)}
                  disabled={busy !== null}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${m.email}`}
                  hitSlop={8}
                  style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: busy === m.email ? 0.4 : 1 }}
                >
                  <Icon name={{ ios: 'minus.circle.fill', android: 'remove_circle' }} size={22} color={colors.danger} />
                </Pressable>
              ) : undefined
            }
          />
        ))}
        {!team.members.length ? <Body tone="tertiary">{owner ? 'No one else yet.' : 'No other members.'}</Body> : null}
      </Card>
      {owner && team.invites.length ? (
        <Card>
          <Body tone="secondary">Pending invitations</Body>
          {team.invites.map((inv, i) => (
            <Row
              key={inv.email}
              first={i === 0}
              title={inv.email}
              subtitle={inviteStatusLabel(inv)}
              icon={{ ios: 'envelope', android: 'mail' }}
              right={
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Pressable
                    onPress={() => resend(inv.email)}
                    disabled={busy !== null}
                    accessibilityRole="button"
                    accessibilityLabel={`Resend the invitation to ${inv.email}`}
                    hitSlop={8}
                    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: busy === `resend:${inv.email}` ? 0.4 : 1 }}
                  >
                    <Icon name={{ ios: 'arrow.clockwise', android: 'refresh' }} size={20} color={colors.primary} />
                  </Pressable>
                  <Pressable
                    onPress={() => cancelInvite(inv.email)}
                    disabled={busy !== null}
                    accessibilityRole="button"
                    accessibilityLabel={`Cancel the invitation to ${inv.email}`}
                    hitSlop={8}
                    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: busy === `cancel:${inv.email}` ? 0.4 : 1 }}
                  >
                    <Icon name={{ ios: 'xmark.circle.fill', android: 'cancel' }} size={22} color={colors.danger} />
                  </Pressable>
                </View>
              }
            />
          ))}
        </Card>
      ) : null}
      {owner ? (
        <Card>
          {sent ? <Banner tone="success" title={sent} /> : null}
          {teamFull(team) ? (
            <Body tone="tertiary">Your team is full ({teamCountLabel(team)}). Remove someone or cancel an invitation to invite another person.</Body>
          ) : (
            <View style={{ gap: space.sm }}>
              <Field
                label="Invite by email"
                placeholder="name@example.com"
                value={email}
                onChangeText={(v) => {
                  setEmail(v);
                  setAddError(undefined);
                  setSent(undefined);
                }}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                textContentType="emailAddress"
                returnKeyType="done"
                onSubmitEditing={add}
                editable={busy !== 'add'}
              />
              <FieldError message={addError} />
              <Button variant="secondary" title="Send invitation" onPress={add} loading={busy === 'add'} disabled={!email.trim()} style={{ alignSelf: 'flex-start' }} />
            </View>
          )}
        </Card>
      ) : (
        <Card>
          {known ? (
            <Button variant="destructive" title="Leave this shop" onPress={() => leave(known)} loading={busy === 'leave'} />
          ) : leaving ? (
            <View style={{ gap: space.sm }}>
              <Field
                label="The email you signed in with"
                value={ownEmail}
                onChangeText={setOwnEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
              />
              <Button variant="destructive" title="Leave this shop" onPress={() => leave(ownEmail)} loading={busy === 'leave'} disabled={!validEmail(ownEmail)} />
            </View>
          ) : (
            <Button variant="destructive" title="Leave this shop" onPress={() => setLeaving(true)} />
          )}
        </Card>
      )}
    </Section>
  );
}
