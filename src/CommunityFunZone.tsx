import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from './supabase-client';
import { Award, Flame, Heart, Laugh, MessageCircle, RefreshCw, Sparkles, Trophy, Users, Vote, Check, Crown } from 'lucide-react';

type Entry = { id: string; response: string; created_at: string; user_id: string; username: string };
type Reaction = { response_id: string; user_id: string; reaction: string };
type ActivityMode = 'daily' | 'battle' | 'guess' | 'would' | 'leaders';

const dailyPrompts = [
  'Give one Lagos Babies member a genuine shout-out and tell us why they make the community better.',
  'Describe your perfect weekend in Lagos in one sentence.',
  'Share one small win you are celebrating today.',
  'Create a funny, clean caption for an imaginary Lagos traffic scene.',
  'Recommend one song that can instantly improve someone’s mood.',
  'Share one useful life tip you wish you had learned earlier.',
  'Describe Lagos Babies in exactly five words.',
  'Tell us one thing that always makes you laugh.'
];
const battlePrompts = [
  'CAPTION CLASH: Write the funniest clean caption for “When NEPA takes light just as the film gets interesting.”',
  'ONE-LINE SHOWDOWN: Describe Lagos in one line that will make the community laugh.',
  'CREATIVE CLASH: Invent a catchy slogan for Lagos Babies.',
  'VIBE BATTLE: Recommend one song and give us one reason it deserves the community playlist.'
];
const wouldYouRather = [
  ['Never experience Lagos traffic again', 'Never have network problems again'],
  ['Unlimited jollof rice', 'Unlimited suya'],
  ['Free flights for life', 'Free meals for life'],
  ['Always arrive 20 minutes early', 'Always arrive 20 minutes late'],
  ['A weekend at a luxury hotel', 'A weekend exploring a new city'],
  ['Be famous for kindness', 'Be famous for creativity']
];
const mysteryPlayers = [
  { clues: ['I am a Nigerian football legend.', 'I was famous for my powerful left foot.', 'I played for clubs including Inter Milan.'], answer: 'Jay-Jay Okocha' },
  { clues: ['I am an Argentine football star.', 'I won the 2022 FIFA World Cup.', 'My first name is Lionel.'], answer: 'Lionel Messi' },
  { clues: ['I am a Portuguese football star.', 'I have played for Manchester United and Real Madrid.', 'My initials are CR.'], answer: 'Cristiano Ronaldo' },
  { clues: ['I am a Nigerian music star.', 'I am known for the global hit “Essence”.', 'My stage name starts with W.'], answer: 'Wizkid' },
  { clues: ['I am a Nigerian footballer.', 'I captained the Super Eagles.', 'I played as a goalkeeper.'], answer: 'Vincent Enyeama' }
];
const reactions = [{ key: 'heart', label: '❤️', icon: Heart }, { key: 'fire', label: '🔥', icon: Flame }, { key: 'laugh', label: '😂', icon: Laugh }, { key: 'clap', label: '👏', icon: Award }];
const dayStamp = () => { const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()); const part = (type: string) => parts.find(item => item.type === type)?.value || '00'; return part('year') + '-' + part('month') + '-' + part('day'); };
const dayNumber = () => { const stamp = dayStamp(); const year = Number(stamp.slice(0, 4)); return Math.floor((Date.parse(stamp + 'T00:00:00Z') - Date.parse(year + '-01-01T00:00:00Z')) / 86400000); };
const initials = (value: string) => (value || 'LB').slice(0, 2).toUpperCase();

export default function CommunityFunZone() {
  const today = dayStamp();
  const dailyPrompt = dailyPrompts[((dayNumber() % dailyPrompts.length) + dailyPrompts.length) % dailyPrompts.length];
  const battlePrompt = battlePrompts[((dayNumber() % battlePrompts.length) + battlePrompts.length) % battlePrompts.length];
  const would = wouldYouRather[((dayNumber() % wouldYouRather.length) + wouldYouRather.length) % wouldYouRather.length];
  const mystery = mysteryPlayers[((dayNumber() % mysteryPlayers.length) + mysteryPlayers.length) % mysteryPlayers.length];
  const [mode, setMode] = useState<ActivityMode>('daily');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [reactionRows, setReactionRows] = useState<Reaction[]>([]);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [userId, setUserId] = useState('');
  const [myVote, setMyVote] = useState<number | null>(null);
  const [voteCounts, setVoteCounts] = useState([0, 0]);
  const [revealed, setRevealed] = useState(false);
  const [guess, setGuess] = useState('');
  const [guessResult, setGuessResult] = useState('');
  const [openComments, setOpenComments] = useState<string | null>(null);
  const [comments, setComments] = useState<Record<string, Entry[]>>({});
  const [commentDraft, setCommentDraft] = useState('');
  const activityKey = mode === 'battle' ? 'caption-battle:' + today : 'daily-challenge:' + today;
  const feedTitle = mode === 'battle' ? 'Caption Clash entries' : 'Today’s community entries';

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id || ''));
  }, []);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.from('community_challenge_responses')
      .select('id,response,created_at,user_id,players(username)')
      .in('challenge_key', mode === 'leaders' ? ['daily-challenge:' + today, 'caption-battle:' + today] : [activityKey])
      .order('created_at', { ascending: false }).limit(100);
    if (error) { setNotice(error.message || 'Could not load community entries.'); setLoading(false); return; }
    const rows = (data || []).map((row: any) => ({ id: row.id, response: row.response, created_at: row.created_at, user_id: row.user_id, username: row.players?.username || 'Community player' }));
    setEntries(rows);
    if (rows.length) {
      const { data: reacts, error: reactionError } = await supabase.from('community_fun_reactions').select('response_id,user_id,reaction').in('response_id', rows.map(row => row.id));
      if (reactionError) setNotice(reactionError.message || 'Reactions could not load.');
      else setReactionRows((reacts || []) as Reaction[]);
    } else setReactionRows([]);
    setLoading(false);
  }, [activityKey, mode, today]);

  useEffect(() => {
    void loadFeed();
    const channel = supabase.channel('fun-feed-' + activityKey)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'community_challenge_responses' }, () => { void loadFeed(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'community_fun_reactions' }, () => { void loadFeed(); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [activityKey, loadFeed]);

  const loadVotes = useCallback(async () => {
    const { data, error } = await supabase.from('community_poll_votes').select('option_index,user_id').eq('poll_key', 'would-you-rather:' + today);
    if (error) { setNotice(error.message || 'The live vote could not load.'); return; }
    const counts = [0, 0];
    let own: number | null = null;
    (data || []).forEach((row: any) => { if (row.option_index === 0 || row.option_index === 1) counts[row.option_index]++; if (row.user_id === userId) own = row.option_index; });
    setVoteCounts(counts); setMyVote(own);
  }, [today, userId]);
  useEffect(() => {
    void loadVotes();
    const channel = supabase.channel('fun-wyr-' + today).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'community_poll_votes', filter: 'poll_key=eq.would-you-rather:' + today }, () => { void loadVotes(); }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [today, loadVotes]);

  const postEntry = async () => {
    const value = draft.trim();
    if (!userId) { setNotice('Please sign in before joining the activity.'); return; }
    if (value.length < 2 || value.length > 500) { setNotice('Your entry must be between 2 and 500 characters.'); return; }
    setBusy(true);
    const { error } = await supabase.from('community_challenge_responses').insert({ challenge_key: activityKey, user_id: userId, response: value });
    setBusy(false);
    if (error) { setNotice(error.message || 'Your entry could not be posted.'); return; }
    setDraft(''); setNotice('Your entry is live. The community can react to it now.'); void loadFeed();
  };

  const toggleReaction = async (entry: Entry, reaction: string) => {
    if (!userId) { setNotice('Please sign in to react.'); return; }
    const existing = reactionRows.find(row => row.response_id === entry.id && row.user_id === userId && row.reaction === reaction);
    if (existing) {
      const { error } = await supabase.from('community_fun_reactions').delete().eq('response_id', entry.id).eq('user_id', userId).eq('reaction', reaction);
      if (error) setNotice(error.message || 'Reaction could not be removed.');
    } else {
      const { error } = await supabase.from('community_fun_reactions').insert({ response_id: entry.id, user_id: userId, reaction });
      if (error && error.code !== '23505') setNotice(error.message || 'Reaction could not be added.');
    }
    const { data } = await supabase.from('community_fun_reactions').select('response_id,user_id,reaction').in('response_id', entries.map(row => row.id));
    setReactionRows((data || []) as Reaction[]);
  };

  const loadComments = async (entryId: string) => {
    const { data, error } = await supabase.from('community_challenge_responses').select('id,response,created_at,user_id,players(username)')
      .eq('challenge_key', 'fun-comment:' + entryId).order('created_at', { ascending: true }).limit(30);
    if (error) { setNotice(error.message || 'Comments could not load.'); return; }
    setComments(previous => ({ ...previous, [entryId]: (data || []).map((row: any) => ({ id: row.id, response: row.response, created_at: row.created_at, user_id: row.user_id, username: row.players?.username || 'Community player' })) }));
  };
  const postComment = async (entryId: string) => {
    const value = commentDraft.trim();
    if (!userId) { setNotice('Please sign in to comment.'); return; }
    if (value.length < 2 || value.length > 300) { setNotice('Comment must be between 2 and 300 characters.'); return; }
    const { error } = await supabase.from('community_challenge_responses').insert({ challenge_key: 'fun-comment:' + entryId, user_id: userId, response: value });
    if (error) { setNotice(error.message || 'Comment could not be posted.'); return; }
    setCommentDraft(''); await loadComments(entryId);
  };
  const vote = async (option: number) => {
    if (!userId) { setNotice('Please sign in to vote.'); return; }
    if (myVote !== null) return;
    const { error } = await supabase.from('community_poll_votes').insert({ poll_key: 'would-you-rather:' + today, option_index: option, user_id: userId });
    if (error) { setNotice(error.code === '23505' ? 'You have already voted today.' : (error.message || 'Vote could not be saved.')); }
    await loadVotes();
  };

  const leaderboard = useMemo(() => {
    const scores = new Map<string, { username: string; points: number; entries: number }>();
    entries.forEach(entry => {
      const score = reactionRows.filter(row => row.response_id === entry.id).length;
      const current = scores.get(entry.user_id) || { username: entry.username, points: 0, entries: 0 };
      current.points += score; current.entries += 1; scores.set(entry.user_id, current);
    });
    return [...scores.entries()].map(([id, value]) => ({ id, ...value })).sort((a, b) => b.points - a.points || b.entries - a.entries).slice(0, 8);
  }, [entries, reactionRows]);

  const tabs: { id: ActivityMode; label: string; icon: any }[] = [
    { id: 'daily', label: 'Daily Challenge', icon: Sparkles },
    { id: 'battle', label: 'Live Battle', icon: Flame },
    { id: 'would', label: 'Would You Rather', icon: Vote },
    { id: 'guess', label: 'Guess the Player', icon: Users },
    { id: 'leaders', label: 'Fun Leaderboard', icon: Trophy }
  ];

  return <section className="community-fun-zone">
    <div className="fun-zone-heading">
      <div><span className="entertainment-kicker">THE COMMUNITY PLAYGROUND</span><h2>Community <em>Fun Zone</em></h2><p>Real entries, live reactions and friendly competition across Lagos Babies.</p></div>
      <div className="fun-live-indicator"><i/> LIVE COMMUNITY</div>
    </div>
    <div className="fun-zone-tabs">{tabs.map(tab => <button key={tab.id} className={mode === tab.id ? 'active' : ''} onClick={() => { setMode(tab.id); setNotice(''); }}>{<tab.icon size={15}/>}<span>{tab.label}</span></button>)}</div>
    {mode === 'daily' && <div className="fun-feature-card">
      <span className="entertainment-kicker">TODAY’S SHARED CHALLENGE · {today}</span><h3>{dailyPrompt}</h3>
      <p>Everyone gets the same challenge. Post your entry and let the community react.</p>
      <textarea value={draft} onChange={e => setDraft(e.target.value)} maxLength={500} placeholder="Write your entry for the community..." />
      <div className="fun-compose-foot"><small>{draft.length}/500 characters</small><button disabled={busy} onClick={() => void postEntry()}>{busy ? 'Posting…' : 'Post my entry'} <MessageCircle size={14}/></button></div>
    </div>}
    {mode === 'battle' && <div className="fun-feature-card battle-feature">
      <span className="entertainment-kicker">OPEN BATTLE · EVERYONE CAN ENTER</span><h3>{battlePrompt}</h3><p>Drop your best line. Members react to entries and the most-loved entry leads today’s battle.</p>
      <textarea value={draft} onChange={e => setDraft(e.target.value)} maxLength={300} placeholder="Enter the battle with your best line..." />
      <div className="fun-compose-foot"><small>{draft.length}/300 characters</small><button disabled={busy} onClick={() => void postEntry()}>{busy ? 'Entering…' : 'Enter the battle'} <Flame size={14}/></button></div>
    </div>}
    {mode === 'would' && <div className="fun-feature-card">
      <span className="entertainment-kicker">LIVE COMMUNITY SPLIT</span><h3>Would you rather…?</h3><p>Pick one side. Results update as the community votes.</p>
      <div className="wyr-options">{would.map((option, index) => <button key={option} className={myVote === index ? 'selected' : ''} disabled={myVote !== null} onClick={() => void vote(index)}><b>{String.fromCharCode(65 + index)}</b><span>{option}</span><strong>{voteCounts[index]} votes · {voteCounts[0] + voteCounts[1] ? Math.round(voteCounts[index] / (voteCounts[0] + voteCounts[1]) * 100) : 0}%</strong></button>)}</div>
      <small className="fun-vote-note">{myVote === null ? 'One vote per player each day.' : 'Your vote is counted. Come back tomorrow for a new choice.'}</small>
    </div>}
    {mode === 'guess' && <div className="fun-feature-card guess-feature">
      <span className="entertainment-kicker">MYSTERY PLAYER · DAILY ROUND</span><h3>Can you identify the player?</h3>
      <div className="mystery-clues">{mystery.clues.map((clue, index) => <p key={clue}><b>CLUE {index + 1}</b>{clue}</p>)}</div>
      <form onSubmit={event => { event.preventDefault(); const correct = guess.trim().toLowerCase() === mystery.answer.toLowerCase(); setGuessResult(correct ? 'Correct! You got today’s mystery player.' : 'Not quite. Try again or reveal the answer when you are ready.'); }}>
        <input value={guess} onChange={event => { setGuess(event.target.value); setGuessResult(''); }} placeholder="Enter the player’s name..." />
        <button type="submit">Check answer</button>
      </form>
      {guessResult && <p className="guess-result">{guessResult}</p>}
      <button className="reveal-answer" onClick={() => setRevealed(value => !value)}>{revealed ? 'Hide answer' : 'Reveal answer'}</button>
      {revealed && <p className="mystery-answer">Today’s answer: <b>{mystery.answer}</b></p>}
    </div>}
    {mode === 'leaders' && <div className="fun-feature-card">
      <span className="entertainment-kicker">TODAY’S TOP CONTRIBUTORS</span><h3>Community Fun Leaderboard</h3><p>Ranked by reactions received on today’s shared challenge or battle.</p>
      {leaderboard.length ? <div className="fun-leader-list">{leaderboard.map((row, index) => <div className="fun-leader-row" key={row.id}><span>{index === 0 ? <Crown size={17}/> : String(index + 1).padStart(2, '0')}</span><b>{row.username}</b><small>{row.entries} {row.entries === 1 ? 'entry' : 'entries'}</small><strong>{row.points} reactions</strong></div>)}</div> : <div className="fun-empty"><Trophy size={24}/><b>No entries yet</b><span>Be the first to participate and claim the top spot.</span></div>}
    </div>}
    {(mode === 'daily' || mode === 'battle') && <div className="fun-feed-section">
      <div className="fun-feed-heading"><div><span className="entertainment-kicker">COMMUNITY WALL</span><h3>{feedTitle}</h3></div><button onClick={() => void loadFeed()}><RefreshCw size={14}/> Refresh</button></div>
      {loading ? <div className="fun-empty">Loading community entries…</div> : entries.length === 0 ? <div className="fun-empty"><Users size={24}/><b>No entries yet</b><span>Start the activity and be the first to post.</span></div> : <div className="fun-entry-list">{entries.map(entry => {
        const ownReactions = reactionRows.filter(row => row.response_id === entry.id);
        return <article className="fun-entry-card" key={entry.id}><div className="fun-entry-top"><span className="fun-entry-avatar">{initials(entry.username)}</span><div><b>{entry.username}</b><small>{new Date(entry.created_at).toLocaleString()}</small></div></div><p>{entry.response}</p><div className="fun-entry-actions">{reactions.map(reaction => { const count = ownReactions.filter(row => row.reaction === reaction.key).length; const selected = ownReactions.some(row => row.user_id === userId && row.reaction === reaction.key); return <button key={reaction.key} className={selected ? 'selected' : ''} onClick={() => void toggleReaction(entry, reaction.key)}>{reaction.label} <small>{count}</small></button>; })}<button className="fun-comment-toggle" onClick={() => { if (openComments === entry.id) setOpenComments(null); else { setOpenComments(entry.id); void loadComments(entry.id); } }}><MessageCircle size={13}/> Comment</button></div>
        {openComments === entry.id && <div className="fun-comments"><div>{(comments[entry.id] || []).map(comment => <p key={comment.id}><b>{comment.username}</b> {comment.response}</p>)}</div><form onSubmit={event => { event.preventDefault(); void postComment(entry.id); }}><input value={commentDraft} onChange={event => setCommentDraft(event.target.value)} maxLength={300} placeholder="Write a kind comment..." /><button type="submit">Send</button></form></div>}</article>;
      })}</div>}
    </div>}
    {notice && <p className="fun-notice" role="status">{notice}</p>}
    <p className="game-footnote"><Users size={14}/> Keep it friendly. No wallet deductions, real-money prizes or private player information.</p>
  </section>;
}
