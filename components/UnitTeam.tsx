import React, { useEffect, useState } from 'react';
import { Image, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { api } from './lib/axios';
import { getTheme } from '../src/utils';
import { TeamPerformance } from './TeamPerformance';

type Team = {
  unit_id: number;
  leader: number;
  co_leader_id: number | null;
  members: number[];
  people: { id: number; name: string | null; profile_url: string | null }[];
};

function Avatar({ name, uri, dark }: { name: string; uri: string | null; dark: boolean }) {
  const [failed, setFailed] = useState(false);
  const theme = getTheme(dark);
  const size = { width: 42, height: 42, borderRadius: 21 };
  if (uri && !failed) return <Image source={{ uri }} style={size} onError={() => setFailed(true)} />;
  return <View style={{ ...size, backgroundColor: theme.surface, alignItems: 'center', justifyContent: 'center' }}>
    <Text style={{ color: theme.text, fontWeight: '700' }}>{name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}</Text>
  </View>;
}

export function UnitTeam({ userId, unitId, dark, close }: {
  userId: number; unitId: number; dark: boolean; close: () => void;
}) {
  const theme = getTheme(dark);
  const [team, setTeam] = useState<Team>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [performance, setPerformance] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api.get<Team>('/responder/team', { signal: controller.signal }).then(({ data }) => {
      if (Number(data.unit_id) !== unitId) throw new Error();
      setTeam(data);
    }).catch(e => {
      if (!controller.signal.aborted) setError(e.response?.status === 409
        ? 'Ask an admin to check your team’s agency assignments.'
        : 'Team unavailable. Check your assignment and connection.');
    });
    return () => controller.abort();
  }, [unitId, userId]);

  const switchView = <TouchableOpacity accessibilityRole="button" onPress={() => setPerformance(!performance)}
    style={{ padding: 14, borderRadius: 12, backgroundColor: theme.surfaceAlt }}>
    <Text style={{ color: theme.text, fontWeight: '700' }}>{performance ? '‹ Team roster' : 'Team performance  ›'}</Text>
  </TouchableOpacity>;
  if (performance) return <>{switchView}<TeamPerformance dark={dark} /></>;
  if (!team) return <>{switchView}<Text style={{ color: theme.text }}>{error || 'Loading team…'}</Text></>;
  const editable = team.leader === userId;
  const query = search.trim().toLowerCase();
  const visible = team.people.filter(person => !query || person.name?.toLowerCase().includes(query));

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
    {switchView}
    <Text style={{ color: theme.textSecondary }}>Unit {unitId} · {editable ? 'Choose one backup and your members. Tap again to remove.' : 'Assigned responders'}</Text>
    <TextInput accessibilityLabel="Search responders" placeholder="Search responders by name" value={search}
      onChangeText={setSearch} autoCorrect={false} returnKeyType="search" placeholderTextColor={theme.textSecondary}
      style={{ color: theme.text, backgroundColor: theme.surfaceAlt, padding: 14, borderRadius: 12 }} />
    {!visible.length && <Text style={{ color: theme.textSecondary }}>No matching responders.</Text>}
    {visible.map(({ id, name, profile_url }) => {
      const co = id === team.co_leader_id;
      const member = team.members.includes(id);
      return <View key={id} style={{ padding: 12, backgroundColor: theme.surfaceAlt, borderRadius: 12, gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Avatar key={profile_url} uri={profile_url} name={name?.trim() || 'Responder'} dark={dark} />
          <Text style={{ flex: 1, color: theme.text, fontWeight: '700' }}>{name || 'Responder'}{id === userId ? ' (you)' : ''}</Text>
        </View>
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
