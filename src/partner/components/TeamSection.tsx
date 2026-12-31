import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { FieldError } from '@/partner/components/FieldError';
import { signedInEmail } from '@/partner/lib/session';
import { canManage, checkAddMember, normalizeEmail, TEAM_EXPLANATION, teamCountLabel, teamFull, validEmail } from '@/partner/lib/team';
import { addMember, leaveShop, loadTeam, profileStore, removeMember, teamStore } from '@/partner/lib/teamClient';
import { Body, Button, Card, Field, Icon, Row, Section } from '@/shared/components/ui';
import { useStore } from '@/shared/store';
import { space, useTheme } from '@/shared/theme';
/**
 * Settings → Team. Owner: the owner row, members with remove, add by email, "x of 5".
 * Member: the same list read-only, and "Leave this shop" (then this phone signs out).
 */
export function TeamSection() {
  const { colors } = useTheme();
  const { team, error } = useStore(teamStore);
  const { role } = useStore(profileStore);
  const [email, setEmail] = useState('');
  const [addError, setAddError] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [ownEmail, setOwnEmail] = useState('');
  useFocusEffect(
    useCallback(() => {
      void loadTeam();
    }, [])
  );
  // An older server without teams: show nothing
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
    if (!check.ok) {
      setAddError(check.message);
      return;
    }
    setBusy('add');
    const r = await addMember(check.email);
    setBusy(null);
    if (!r.ok) setAddError(r.message);
    else setEmail('');
  };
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
      {owner ? (
        <Card>
          {teamFull(team) ? (
            <Body tone="tertiary">Your team is full ({teamCountLabel(team)}). Remove someone to add another person.</Body>
          ) : (
            <View style={{ gap: space.sm }}>
              <Field
                label="Add someone by email"
                placeholder="name@example.com"
                value={email}
                onChangeText={(v) => {
                  setEmail(v);
                  setAddError(undefined);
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
              <Button variant="secondary" title="Add to team" onPress={add} loading={busy === 'add'} disabled={!email.trim()} style={{ alignSelf: 'flex-start' }} />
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
