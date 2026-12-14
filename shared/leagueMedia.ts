/** Public, immutable copies of what each account said at the time. */
export interface MediaPost {
  id: string;
  season: number;
  week: number;
  day?: number;
  kind: 'result' | 'interview' | 'official' | 'player' | 'rumour' | 'ranking' | 'decision' | 'calendar';
  author: string;
  role: '媒体' | '俱乐部' | '职业选手' | '业余选手' | '普通玩家' | '观众' | '粉丝' | '评委';
  text: string;
  replyTo?: string;
  playerId?: string;
  clubId?: string;
  tournamentId?: string;
  matchId?: string;
  /** The ballot year can differ from the season in which rivals meet again. */
  rankingSeason?: number;
}

export interface LeagueMedia {
  /** Newest first. Only published posts are shown to the player. */
  posts: MediaPost[];
}
