import React, { useEffect, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';
import { api } from './lib/axios';
import { getTheme } from '../src/utils';

type Leader = {
  leader_id: number | null; name: string | null; responses: number; completed: number;
  accepts: number; arrivals: number; accept_ms: number | null; travel_ms: number | null;
};
type ResponseRow = {
  report_id: number; leader_name: string | null; accepted_by: number; arrived_by: number | null;
  accepted_ms: number; arrived_ms: number | null; completed_ms: number | null; accept_delay_ms: number | null;
  estimated_ms: number | null; estimate_s: number; estimate_m: number; eta_delta_s: number | null;
  roster: { id: number; name: string; role: string }[];
};
type Summary = { leaders: Leader[]; rows: ResponseRow[]; total: number };
type Replay = { meters: number | null; segments: string[]; frames: [number, number, number][] };
const endpoint = '/responder/team/performance';
const time = (ms: number) => new Date(Number(ms)).toLocaleString();
const duration = (ms: number | null) => ms == null ? '—' :
  ms < 60000 ? (ms / 1000).toFixed(1) + ' s' : (ms / 60000).toFixed(1) + ' min';

function RouteReplay({ report, dark }: { report: number; dark: boolean }) {
  const theme = getTheme(dark);
  const [route, setRoute] = useState<Replay>();
  const [error, setError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    api.get<Replay>(endpoint + '/' + report, { signal: request.signal })
      .then(res => setRoute(res.data)).catch(() => setError(true));
    return () => request.abort();
  }, [report]);
  useEffect(() => {
    if (!playing || !route) return;
    if (index >= route.frames.length - 1) { setPlaying(false); return; }
    const timer = setTimeout(() => setIndex(index + 1), 150);
    return () => clearTimeout(timer);
  }, [index, playing, route]);
  const frame = route?.frames[index];
  if (!route || !frame) return <Text style={{ color: theme.textSecondary }}>
    {error ? 'Replay unavailable' : route ? 'No GPS samples' : 'Loading GPS…'}
  </Text>;
  return <View>
    <Text style={{ color: theme.text }}>{route.meters == null ? 'Insufficient GPS data' :
      'GPS ≈ ' + route.meters + ' m · ' + route.segments.length + ' segments'}</Text>
    <Svg width="100%" height={160} viewBox="0 0 320 160">
      {route.segments.map((points, i) => <Polyline key={i} points={points} fill="none" stroke={theme.primary} strokeWidth={2.5} />)}
      <Circle cx={frame[0]} cy={frame[1]} r={5} fill="#f97316" />
    </Svg>
    <Text style={{ color: theme.textSecondary }}>{time(frame[2])}</Text>
    {route.frames.length > 1 && <TouchableOpacity accessibilityRole="button" onPress={() => {
      if (index === route.frames.length - 1) setIndex(0);
      setPlaying(!playing);
    }} style={{ paddingVertical: 12 }}><Text style={{ color: theme.primary }}>{playing ? 'Pause' : 'Play route'}</Text></TouchableOpacity>}
  </View>;
}

export function TeamPerformance({ dark }: { dark: boolean }) {
  const theme = getTheme(dark);
  const text = { color: theme.text };
  const muted = { color: theme.textSecondary };
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Summary>();
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<number>();
  const [replay, setReplay] = useState<number>();
  useEffect(() => {
    const request = new AbortController();
    setData(undefined);
    setError(false);
    setOpen(undefined);
    setReplay(undefined);
    api.get<Summary>(endpoint, { params: { page }, signal: request.signal })
      .then(res => setData(res.data)).catch(() => { if (!request.signal.aborted) setError(true); });
    return () => request.abort();
  }, [page]);
  if (!data) return <Text style={text}>{error ? 'Performance unavailable' : 'Loading performance…'}</Text>;
  if (!data.total) return <Text style={text}>No recorded responses yet.</Text>;
  return <>
    <Text style={muted}>{data.total} accepted reports · leader at first acceptance</Text>
    {(['accept_ms', 'travel_ms'] as const).map(metric => {
      const accept = metric === 'accept_ms';
      const max = Math.max(1, ...data.leaders.map(l => Number(l[metric])));
      return <View key={metric} style={{ backgroundColor: theme.surfaceAlt, borderRadius: 14, padding: 14, gap: 12 }}>
        <Text style={[text, { fontWeight: '700' }]}>{accept ? 'Incoming → Accept' : 'Accept → Arrived'} · average</Text>
        {data.leaders.map(l => <View key={l.leader_id ?? 'none'} style={{ gap: 5 }}>
          <Text style={text}>{l.name || 'Unassigned'} · {duration(l[metric])}</Text>
          <View style={{ backgroundColor: theme.surface, borderRadius: 4 }}>
            <View style={{ height: 7, borderRadius: 4, backgroundColor: accept ? theme.primary : '#12ad87',
              width: `${100 * Number(l[metric]) / max}%` }} />
          </View>
          <Text style={muted}>{accept ? l.accepts : l.arrivals} timed / {l.responses} accepted · {l.completed} completed</Text>
        </View>)}
      </View>;
    })}
    <Text style={muted}>Only recorded times count. Arrival is manually confirmed.</Text>
    {data.rows.map(row => {
      const actor = (id: number | null) => row.roster.find(p => p.id === id)?.name || '—';
      const expanded = open === row.report_id;
      return <View key={row.report_id} style={{ backgroundColor: theme.surfaceAlt, borderRadius: 12, padding: 12, gap: 6 }}>
        <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => {
          setOpen(expanded ? undefined : row.report_id); setReplay(undefined);
        }}>
          <Text style={[text, { fontWeight: '700' }]}>#{row.report_id} · {row.leader_name || 'Unassigned'} {expanded ? '−' : '+'}</Text>
          <Text style={muted}>{time(row.accepted_ms)}</Text>
        </TouchableOpacity>
        {expanded && <>
          {row.roster.map(p => <Text key={p.id} style={muted}>{p.role} · {p.name}</Text>)}
          <Text style={text}>Accepted by {actor(row.accepted_by)} · {duration(row.accept_delay_ms)}</Text>
          <Text style={text}>{row.arrived_ms ? 'Arrived by ' + actor(row.arrived_by) + ' · ' + time(row.arrived_ms) + ' · ' + duration(row.arrived_ms - row.accepted_ms) : 'Arrival not recorded'}</Text>
          <Text style={text}>{row.completed_ms ? 'Completed ' + time(row.completed_ms) : 'Completion not recorded'}</Text>
          <Text style={text}>{row.estimated_ms ? 'First route · ' + row.estimate_m + ' m · ' + duration(row.estimate_s * 1000) + ' · ETA ' + time(Number(row.estimated_ms) + row.estimate_s * 1000) : 'No initial route estimate'}</Text>
          {row.eta_delta_s != null && <Text style={text}>{row.eta_delta_s === 0 ? 'On time' :
            duration(Math.abs(row.eta_delta_s) * 1000) + (row.eta_delta_s > 0 ? ' after ETA' : ' before ETA')}</Text>}
          {!!row.arrived_ms && (replay === row.report_id ? <RouteReplay report={row.report_id} dark={dark} /> :
            <TouchableOpacity accessibilityRole="button" onPress={() => setReplay(row.report_id)} style={{ paddingVertical: 10 }}>
              <Text style={{ color: theme.primary }}>Route replay</Text>
            </TouchableOpacity>)}
        </>}
      </View>;
    })}
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      {page > 1 && <TouchableOpacity onPress={() => setPage(page - 1)}><Text style={text}>Previous</Text></TouchableOpacity>}
      {page * 10 < data.total && <TouchableOpacity onPress={() => setPage(page + 1)}><Text style={text}>Next</Text></TouchableOpacity>}
    </View>
  </>;
}
