import React, { useEffect, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { api } from './lib/axios';
import { getTheme } from '../src/utils';

type Team = {
  unit_id: number;
  leader: number;
  co_leader_id: number | null;
  members: number[];
  people: { id: number; name: string }[];
};

export function UnitTeam({ userId, unitId, dark, close }: {
  userId: number; unitId: number; dark: boolean; close: () => void;
}) {
  const theme = getTheme(dark);
  const [team, setTeam] = useState<Team>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api.get<Team>('/responder/team', { signal: controller.signal }).then(({ data }) => {
      if (Number(data.unit_id) !== unitId) throw new Error();
      setTeam(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Team unavailable. Check your assignment and connection.');
    });
    return () => controller.abort();
  }, [unitId, userId]);

  if (!team) return <Text style={{ color: theme.text }}>{error || 'Loading team…'}</Text>;
  const editable = team.leader === userId;

  async function save() {
    if (!team || saving || !editable) return;
    setSaving(true);
    try {
      await api.put('/responder/team', { unit_id: unitId, co_leader_id: team.co_leader_id, members: team.members });
      close();
    } catch {
      setError('Team not saved. Reopen My team to check current assignments.');
    } finally {
      setSaving(false);
    }
  }

  return <>
    <Text style={{ color: theme.textSecondary }}>Unit {unitId} · {editable ? 'Choose one backup and your members. Tap again to remove.' : 'Assigned responders'}</Text>
    {team.people.map(({ id, name }) => {
      const co = id === team.co_leader_id;
      const member = team.members.includes(id);
      return <View key={id} style={{ padding: 12, backgroundColor: theme.surfaceAlt, borderRadius: 12, gap: 8 }}>
        <Text style={{ color: theme.text, fontWeight: '700' }}>{name}{id === userId ? ' (you)' : ''}</Text>
        {id === team.leader || !editable
          ? <Text style={{ color: theme.textSecondary }}>{id === team.leader ? 'Team leader' : co ? 'Co-leader' : 'Member'}</Text>
          : <View style={{ flexDirection: 'row', gap: 8 }}>
            {['Co-leader', 'Member'].map((role, i) => {
              const selected = i === 0 ? co : member;
              return <TouchableOpacity key={role} accessibilityRole="button" accessibilityState={{ selected }}
                disabled={saving} onPress={() => {
                  const members = team.members.filter(person => person !== id);
                  if (i === 1 && !member) members.push(id);
                  if (i === 0 && !co && team.co_leader_id) members.push(team.co_leader_id);
                  setTeam({ ...team, members, co_leader_id: i === 0 ? (co ? null : id) : co ? null : team.co_leader_id });
                }} style={{ flex: 1, padding: 12, borderRadius: 10, backgroundColor: selected ? theme.primary : theme.surface }}>
                <Text style={{ color: selected ? 'white' : theme.text, textAlign: 'center' }}>{role}</Text>
              </TouchableOpacity>;
            })}
          </View>}
      </View>;
    })}
    {!!error && <Text style={{ color: theme.text }}>{error}</Text>}
    {editable && <TouchableOpacity disabled={saving} onPress={save} style={{ backgroundColor: theme.primary, padding: 14, borderRadius: 12 }}>
      <Text style={{ color: 'white', textAlign: 'center', fontWeight: '700' }}>{saving ? 'Saving…' : 'Save team'}</Text>
    </TouchableOpacity>}
  </>;
}
