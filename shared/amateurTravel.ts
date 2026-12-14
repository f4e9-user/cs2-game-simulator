/** A fixed reservation for the registered five. All amounts use save units
 * (thousands of yuan), for the whole team and the whole tournament. */
export interface AmateurTravel {
  kind: 'online' | 'local' | 'regional' | 'international';
  destination: string;
  nights: number;
  playoffLodgingCovered?: boolean;
  entry: number;
  transport: number;
  lodging: number;
  total: number;
}

export function amateurTravelLabel(q: AmateurTravel): string {
  if (q.kind === 'online') return '线上赛';
  const distance = { local: '同城', regional: '异地', international: '跨赛区' }[q.kind];
  const stay = q.nights ? ' · ' + q.nights + ' 晚' : ' · 当天往返';
  return q.destination + ' · ' + distance + stay + (q.playoffLodgingCovered ? ' · 晋级后由主办方续住' : '');
}
