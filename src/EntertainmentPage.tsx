import { useEffect, useRef, useState } from 'react';
import { supabase } from './supabase-client';
import { Award, Brain, Check, ChevronRight, CircleHelp, Clock3, Crown, Dice5, Gamepad2, Lightbulb, MessageCircle, RefreshCw, Sparkles, Trophy, Vote } from 'lucide-react';

type Quiz = { category: string; question: string; answers: string[]; correct: number; fact: string };
const quizzes: Quiz[] = [
  { category: 'Lagos & Nigeria', question: 'What is the capital of Lagos State?', answers: ['Ikeja', 'Victoria Island', 'Epe', 'Badagry'], correct: 0, fact: 'Ikeja is the capital of Lagos State.' },
  { category: 'Lagos & Nigeria', question: 'Which Nigerian city is known as the Coal City?', answers: ['Kano', 'Enugu', 'Ibadan', 'Jos'], correct: 1, fact: 'Enugu is popularly called the Coal City.' },
  { category: 'General knowledge', question: 'Which planet is known as the Red Planet?', answers: ['Venus', 'Jupiter', 'Mars', 'Mercury'], correct: 2, fact: 'Iron minerals give Mars its reddish appearance.' },
  { category: 'General knowledge', question: 'How many sides does a hexagon have?', answers: ['Five', 'Six', 'Seven', 'Eight'], correct: 1, fact: 'A hexagon has six sides.' },
  { category: 'Music', question: 'Which instrument usually has 88 keys?', answers: ['Guitar', 'Violin', 'Piano', 'Flute'], correct: 2, fact: 'A standard full-size piano has 88 keys.' },
  { category: 'Football', question: 'How many players does one football team start with on the pitch?', answers: ['9', '10', '11', '12'], correct: 2, fact: 'A team starts with 11 players, including the goalkeeper.' },
  { category: 'Science', question: 'What gas do plants absorb from the air?', answers: ['Oxygen', 'Carbon dioxide', 'Nitrogen', 'Helium'], correct: 1, fact: 'Plants use carbon dioxide during photosynthesis.' },
  { category: 'General knowledge', question: 'Which ocean is the largest?', answers: ['Atlantic', 'Indian', 'Arctic', 'Pacific'], correct: 3, fact: 'The Pacific Ocean is the largest and deepest ocean.' },
];
const truth = ['What is one small thing that instantly makes your day better?', 'What is the funniest misunderstanding you have ever had?', 'Which song do you know almost word for word?', 'What is one skill you wish you could master?', 'What is your most harmless unpopular opinion?'];
const dare = ['Give someone in the room a genuine compliment.', 'Describe your day using only three emojis.', 'Share a funny two-line story.', 'Say a tongue twister three times quickly.', 'Give your best movie-trailer voice for 10 seconds.'];
const choices = [
  ['Always arrive 20 minutes early', 'Always arrive 20 minutes late'],
  ['Have unlimited jollof rice', 'Have unlimited suya'],
  ['Explore the world for free', 'Eat at your favourite restaurant for free forever'],
  ['Be able to sing every song perfectly', 'Be able to dance every style perfectly'],
];
const puzzles = [
  { q: 'I have keys but no locks. I have space but no room. You can enter, but cannot go outside. What am I?', a: 'keyboard', hint: 'You use me with a computer.' },
  { q: 'The more you take, the more you leave behind. What are they?', a: 'footsteps', hint: 'Think about walking.' },
  { q: 'What has a face and two hands but no arms or legs?', a: 'clock', hint: 'It helps you keep track of time.' },
  { q: 'What gets wetter the more it dries?', a: 'towel', hint: 'You use it after a bath.' },
  { q: 'What has one eye but cannot see?', a: 'needle', hint: 'It is used for sewing.' },
  { q: 'What goes up but never comes down?', a: 'age', hint: 'Everyone gets more of it each birthday.' },
  { q: 'I speak without a mouth and hear without ears. What am I?', a: 'echo', hint: 'You may hear me in a large empty place.' },
  { q: 'What has many teeth but cannot bite?', a: 'comb', hint: 'You use it on your hair.' },
  { q: 'What can travel around the world while staying in one corner?', a: 'stamp', hint: 'It goes on an envelope.' },
  { q: 'What has a neck but no head?', a: 'bottle', hint: 'You can pour a drink from it.' },
];
const shufflePuzzleIndexes = () => {
  const indexes = puzzles.map((_, index) => index);
  for (let i = indexes.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indexes[i], indexes[j]] = [indexes[j], indexes[i]];
  }
  return indexes;
};
const polls = [
  { q: 'Which community night should we host first?', opts: ['Music & vibes', 'Football debate', 'Movie night', 'Quiz showdown'] },
  { q: 'Choose the ultimate party food.', opts: ['Jollof rice', 'Fried rice', 'Small chops', 'Grilled fish'] },
];
const challenges = ['Post your best Lagos-style caption for a random photo.', 'Share a song that always lifts your mood.', 'Give a shout-out to a player who makes the community better.'];

type GameScoreRow = { game_id: string; best_score: number; user_id: string; username?: string };
const gameNames: Record<string, string> = { quiz: 'Quiz Battle', social: 'Truth or Dare', puzzle: 'Word & Puzzles', fun: 'Community Fun' };
const ROUND_SECONDS = 5 * 60;

export default function EntertainmentPage() {
  const [game, setGame] = useState('quiz');
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [remainingByGame, setRemainingByGame] = useState<Record<string, number>>({ quiz: ROUND_SECONDS, social: ROUND_SECONDS, puzzle: ROUND_SECONDS, fun: ROUND_SECONDS });
  const [roundEndedByGame, setRoundEndedByGame] = useState<Record<string, boolean>>({});
  const [startedByGame, setStartedByGame] = useState<Record<string, boolean>>({});
  const [currentPoints, setCurrentPoints] = useState<Record<string, number>>({ quiz: 0, social: 0, puzzle: 0, fun: 0 });
  const currentPointsRef = useRef(currentPoints);
  const [bestScores, setBestScores] = useState<Record<string, number>>({});
  const [leaderboard, setLeaderboard] = useState<GameScoreRow[]>([]);
  const [leaderboardGame, setLeaderboardGame] = useState('quiz');
  const [scoreLoading, setScoreLoading] = useState(true);
  const [scoreNotice, setScoreNotice] = useState('');
  const [timerReady, setTimerReady] = useState(false);
  const [timerStorageKey, setTimerStorageKey] = useState('');
  const [promptCompleted, setPromptCompleted] = useState(false);
  const [quizIndex, setQuizIndex] = useState(0);
  const [answer, setAnswer] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const [round, setRound] = useState(1);
  const [cardIndex, setCardIndex] = useState(0);
  const [truthOrDare, setTruthOrDare] = useState<'truth' | 'dare'>('truth');
  const [choiceIndex, setChoiceIndex] = useState(0);
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [puzzleOrder] = useState<number[]>(() => {
    const order = shufflePuzzleIndexes();
    try {
      const previous = Number(window.localStorage.getItem('lagoslife-last-puzzle'));
      if (order.length > 1 && order[0] === previous) [order[0], order[1]] = [order[1], order[0]];
      window.localStorage.setItem('lagoslife-last-puzzle', String(order[0]));
    } catch { /* Random order still works when storage is unavailable. */ }
    return order;
  });
  const [puzzleIndex, setPuzzleIndex] = useState(0);
  const [puzzleAnswer, setPuzzleAnswer] = useState('');
  const [puzzleSolved, setPuzzleSolved] = useState(false);
  const [puzzleFeedback, setPuzzleFeedback] = useState<'correct' | 'wrong' | 'empty' | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [pollIndex, setPollIndex] = useState(0);
  const [pollVote, setPollVote] = useState<number | null>(null);
  const [challengeIndex, setChallengeIndex] = useState(0);
  const [, setVotes] = useState<Record<string, number>>({});
  const quiz = quizzes[quizIndex % quizzes.length];
  const puzzle = puzzles[puzzleOrder[puzzleIndex % puzzleOrder.length]];
  const poll = polls[pollIndex % polls.length];
  const refreshScoreboards = async () => {
    const { data, error } = await supabase.from('game_best_scores').select('game_id,best_score,user_id').order('best_score', { ascending: false });
    if (error) throw error;
    const rows = (data || []) as GameScoreRow[];
    const ids = [...new Set(rows.map(row => row.user_id))];
    const { data: playersData, error: playersError } = ids.length
      ? await supabase.from('players').select('id,username').in('id', ids)
      : { data: [], error: null };
    if (playersError) throw playersError;
    const names = new Map((playersData || []).map((p: any) => [p.id, p.username || 'Player']));
    const enriched = rows.map(row => ({ ...row, username: String(names.get(row.user_id) || 'Player') }));
    setLeaderboard(enriched);
    const { data: authData } = await supabase.auth.getUser();
    const mine: Record<string, number> = {};
    enriched.filter(row => row.user_id === authData.user?.id).forEach(row => { mine[row.game_id] = row.best_score; });
    setBestScores(mine);
  };
  const saveBestScore = async (gameId: string, scoreValue: number) => {
    try {
      const { error } = await supabase.rpc('submit_game_best_score', { p_game_id: gameId, p_score: scoreValue });
      if (error) throw error;
      setBestScores(previous => ({ ...previous, [gameId]: Math.max(previous[gameId] || 0, scoreValue) }));
      setScoreNotice('Your best score has been saved.');
      await refreshScoreboards();
    } catch (error: any) {
      setScoreNotice(error?.message || 'Could not save your score.');
    }
  };
  useEffect(() => { currentPointsRef.current = currentPoints; }, [currentPoints]);
  useEffect(() => {
    let active = true;
    supabase.auth.getUser().then(({ data }) => {
      if (!active) return;
      const key = 'lagoslife-game-rounds:' + (data.user?.id || 'guest');
      setTimerStorageKey(key);
      try {
        const saved = window.localStorage.getItem(key);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed.remainingByGame) setRemainingByGame(previous => ({ ...previous, ...parsed.remainingByGame }));
          if (parsed.roundEndedByGame) setRoundEndedByGame(parsed.roundEndedByGame);
          if (parsed.startedByGame) setStartedByGame(parsed.startedByGame);
          if (parsed.currentPoints) setCurrentPoints(previous => ({ ...previous, ...parsed.currentPoints }));
        }
      } catch { /* A fresh round is used if saved browser data is unavailable. */ }
      setTimerReady(true);
    }).catch(() => setTimerReady(true));
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!timerReady || !timerStorageKey) return;
    try {
      window.localStorage.setItem(timerStorageKey, JSON.stringify({ remainingByGame, roundEndedByGame, startedByGame, currentPoints }));
    } catch { /* Scores still save to the account when a round ends. */ }
  }, [timerReady, timerStorageKey, remainingByGame, roundEndedByGame, startedByGame, currentPoints]);
  useEffect(() => {
    let active = true;
    refreshScoreboards().catch((error: any) => setScoreNotice(error?.message || 'Scoreboards could not load.'))
      .finally(() => { if (active) setScoreLoading(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const remaining = remainingByGame[game] ?? ROUND_SECONDS;
    if (!timerReady || !startedByGame[game] || roundEndedByGame[game] || remaining <= 0) return;
    const timer = window.setInterval(() => {
      const next = Math.max(0, remaining - 1);
      setRemainingByGame(previous => ({ ...previous, [game]: next }));
      if (next === 0) {
        window.clearInterval(timer);
        setRoundEndedByGame(ended => ({ ...ended, [game]: true }));
        void saveBestScore(game, currentPointsRef.current[game] || 0);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [game, roundEndedByGame[game], remainingByGame[game], startedByGame[game], timerReady]);
  const awardPoints = (gameId: string, amount: number) => {
    if (roundEndedByGame[gameId]) return;
    setCurrentPoints(previous => ({ ...previous, [gameId]: (previous[gameId] || 0) + amount }));
  };
  const startRound = () => {
    if (roundEndedByGame[game] || (remainingByGame[game] ?? ROUND_SECONDS) <= 0) {
      setCurrentPoints(previous => ({ ...previous, [game]: 0 }));
      if (game === 'quiz') setScore(0);
      setRemainingByGame(previous => ({ ...previous, [game]: ROUND_SECONDS }));
      setRoundEndedByGame(previous => ({ ...previous, [game]: false }));
    }
    setStartedByGame(previous => ({ ...previous, [game]: true }));
  };
  const formatTime = (seconds: number) => String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  const tabs = [
    { id: 'quiz', label: 'Quiz Battle', icon: Brain },
    { id: 'social', label: 'Truth or Dare', icon: Dice5 },
    { id: 'puzzle', label: 'Word & Puzzles', icon: Lightbulb },
    { id: 'fun', label: 'Community Fun', icon: Vote },
  ];
  const nextQuestion = () => { setQuizIndex(v => v + 1); setAnswer(null); setRound(v => v + 1); };
  const chooseAnswer = (i: number) => { if (answer !== null || roundEndedByGame.quiz) return; setAnswer(i); if (i === quiz.correct) { setScore(v => v + 1); awardPoints('quiz', 10); } };
  const nextPuzzle = () => {
    const nextIndex = (puzzleIndex + 1) % puzzleOrder.length;
    try { window.localStorage.setItem('lagoslife-last-puzzle', String(puzzleOrder[nextIndex])); } catch { /* Ignore unavailable storage. */ }
    setPuzzleIndex(v => v + 1); setPuzzleAnswer(''); setPuzzleSolved(false); setPuzzleFeedback(null); setShowHint(false); };
  const submitPuzzle = () => {
    const cleanedAnswer = puzzleAnswer.trim().toLowerCase().replace(/[^a-z]/g, '');
    if (!cleanedAnswer) { setPuzzleFeedback('empty'); setPuzzleSolved(false); return; }
    if (puzzleSolved || roundEndedByGame.puzzle) return;
    const isCorrect = cleanedAnswer === puzzle.a;
    setPuzzleSolved(isCorrect);
    if (isCorrect) awardPoints('puzzle', 15);
    setPuzzleFeedback(isCorrect ? 'correct' : 'wrong');
  };
  const votePoll = (i: number) => { if (pollVote !== null || roundEndedByGame.fun) return; setPollVote(i); setVotes(v => ({ ...v, [poll.q]: i })); awardPoints('fun', 2); };
  return <section className="entertainment-page">
    <div className="entertainment-hero">
      <div className="entertainment-hero-copy">
        <span className="entertainment-kicker"><Sparkles size={13}/> THE LAGOS BABIES PLAYGROUND</span>
        <h1>Let the <em>fun begin.</em></h1>
        <p>Take a break, challenge your mind, laugh with the community and make a little noise.</p>
        <div className="entertainment-safe"><ShieldIcon /> Just for fun · No real-money games · No wallet deductions</div>
      </div>
      <div className="entertainment-hero-mark"><Gamepad2 size={42}/><span>PLAY<br/>TOGETHER</span></div>
    </div>
    <div className="entertainment-tabs" role="tablist" aria-label="Entertainment games">
      {tabs.map(t => <button key={t.id} type="button" role="tab" aria-selected={!showLeaderboard && game === t.id} className={!showLeaderboard && game === t.id ? 'active' : ''} onClick={() => { setGame(t.id); setShowLeaderboard(false); }}><t.icon size={16}/><span>{t.label}</span></button>)}
      <button type="button" className={showLeaderboard ? 'active leaderboard-tab' : 'leaderboard-tab'} onClick={() => { setShowLeaderboard(true); void refreshScoreboards(); }}><Trophy size={16}/><span>Leaderboard</span></button>
    </div>
    {!showLeaderboard && <div className="game-round-bar">
      <div className="round-clock"><Clock3 size={18}/><span><small>TIME LEFT</small><b>{formatTime(remainingByGame[game] ?? ROUND_SECONDS)}</b></span></div>
      <div className="round-stat"><small>ROUND SCORE</small><b>{currentPoints[game] || 0}</b></div>
      <div className="round-stat"><small>YOUR BEST</small><b>{bestScores[game] || 0}</b></div>
      {!startedByGame[game] && !roundEndedByGame[game] && <button className="round-start-button" onClick={startRound}>Start game <ChevronRight size={15}/></button>}
      {scoreNotice && <span className="score-save-note" role="status">{scoreNotice}</span>}
    </div>}
    {showLeaderboard && <section className="game-leaderboard">
      <div className="game-leaderboard-heading"><span className="entertainment-kicker">THE PLAYGROUND CHAMPIONS</span><h2>Game Center <em>Leaderboard</em></h2><p>Each player's highest saved score, ranked separately for every game.</p></div>
      <div className="leaderboard-game-tabs">{tabs.map(t => <button key={t.id} className={leaderboardGame === t.id ? 'active' : ''} onClick={() => setLeaderboardGame(t.id)}>{t.label}</button>)}</div>
      {scoreLoading ? <div className="leaderboard-empty">Loading player scores…</div> : leaderboard.filter(row => row.game_id === leaderboardGame).length === 0
        ? <div className="leaderboard-empty"><Trophy size={25}/><b>No scores yet</b><span>Be the first player to set a best score in {gameNames[leaderboardGame]}.</span></div>
        : <div className="leaderboard-list">{leaderboard.filter(row => row.game_id === leaderboardGame).sort((a,b) => b.best_score-a.best_score).map((row,index) => <article className="leaderboard-row" key={row.user_id}><span className="leaderboard-position">{String(index+1).padStart(2,'0')}</span><span className="leaderboard-crown">{index===0 ? <Crown size={18}/> : <Trophy size={16}/>}</span><b>{row.username}</b><strong>{row.best_score.toLocaleString()} <small>PTS</small></strong></article>)}</div>}
    </section>}
    {!showLeaderboard && roundEndedByGame[game] && <div className="game-round-ended"><Trophy size={24}/><b>Time's up!</b><span>Your {gameNames[game]} round is complete. Your score has been saved as a personal best if it beat your previous record.</span><button onClick={startRound}>Start another 5-minute round</button></div>}
    {!showLeaderboard && startedByGame.quiz && game === 'quiz' && <div className={'entertainment-panel' + (roundEndedByGame.quiz ? ' round-ended' : '')}>
      <div className="game-panel-heading"><div><span className="entertainment-kicker">QUICK-FIRE KNOWLEDGE</span><h2>Quiz <em>Battle</em></h2><p>Pick an answer, build your streak and beat your personal best.</p></div><div className="game-score"><small>YOUR SCORE</small><b>{score}</b></div></div>
      <div className="quiz-meta"><span>{quiz.category}</span><span>QUESTION {round}</span></div>
      <h3 className="quiz-question">{quiz.question}</h3>
      <div className="quiz-options">{quiz.answers.map((v,i) => <button key={v} disabled={answer !== null} className={answer === null ? '' : i === quiz.correct ? 'correct' : answer === i ? 'incorrect' : ''} onClick={() => chooseAnswer(i)}><span>{String.fromCharCode(65+i)}</span>{v}{answer !== null && i === quiz.correct && <Check size={17}/>}</button>)}</div>
      {answer !== null && <div className={'answer-feedback ' + (answer === quiz.correct ? 'good' : 'try-again')}><b>{answer === quiz.correct ? 'Correct. Nice one!' : 'Not quite — keep going.'}</b><span>{quiz.fact}</span><button onClick={nextQuestion}>Next question <ChevronRight size={15}/></button></div>}
      <div className="game-footnote"><Trophy size={14}/> Your score is for this play session only.</div>
    </div>}
    {!showLeaderboard && startedByGame.social && game === 'social' && <div className={'entertainment-panel' + (roundEndedByGame.social ? ' round-ended' : '')}>
      <div className="game-panel-heading"><div><span className="entertainment-kicker">GET THE CONVERSATION GOING</span><h2>Truth, Dare <em>& Choices</em></h2><p>Keep it friendly. Everyone can skip a prompt they don't like.</p></div><div className="game-score"><small>PROMPT</small><b>{cardIndex+1}</b></div></div>
      <div className="truth-toggle"><button className={truthOrDare === 'truth' ? 'active' : ''} onClick={() => setTruthOrDare('truth')}>Truth</button><button className={truthOrDare === 'dare' ? 'active' : ''} onClick={() => setTruthOrDare('dare')}>Dare</button></div>
      <div className="prompt-card"><span>{truthOrDare === 'truth' ? '✦ A LITTLE HONESTY' : '✦ YOUR FRIENDLY CHALLENGE'}</span><p>{(truthOrDare === 'truth' ? truth : dare)[cardIndex % (truthOrDare === 'truth' ? truth.length : dare.length)]}</p><button onClick={() => { setCardIndex(v => v+1); setPromptCompleted(false); }}>Another prompt <RefreshCw size={15}/></button><button className="prompt-complete" disabled={promptCompleted || roundEndedByGame.social} onClick={() => { setPromptCompleted(true); awardPoints('social', 5); }}>{promptCompleted ? 'Completed · +5 pts' : 'I completed this prompt · +5 pts'}</button></div>
      <div className="choice-card"><span className="entertainment-kicker">WOULD YOU RATHER?</span><h3>{choices[choiceIndex % choices.length][0]} <i>OR</i> {choices[choiceIndex % choices.length][1]}?</h3><div>{choices[choiceIndex % choices.length].map((v,i)=><button key={v} className={selectedChoice === i ? 'selected' : ''} onClick={() => { if (selectedChoice === null && !roundEndedByGame.social) awardPoints('social', 2); setSelectedChoice(i); }}>{v}</button>)}</div><small>{selectedChoice === null ? 'Choose your side — just for fun.' : 'You picked option ' + (selectedChoice + 1) + '. Share your choice with the room!'}</small><button className="choice-next" onClick={() => {setChoiceIndex(v=>v+1);setSelectedChoice(null);}}>Next choice <ChevronRight size={15}/></button></div>
    </div>}
    {!showLeaderboard && startedByGame.puzzle && game === 'puzzle' && <div className={'entertainment-panel' + (roundEndedByGame.puzzle ? ' round-ended' : '')}>
      <div className="game-panel-heading"><div><span className="entertainment-kicker">GIVE YOUR BRAIN A WORKOUT</span><h2>Word & <em>Puzzle Arena</em></h2><p>Riddles, clues and quick brain teasers.</p></div><div className="game-score"><small>PUZZLE</small><b>{puzzleIndex+1}</b></div></div>
      <div className="puzzle-card"><div className="puzzle-icon"><CircleHelp size={25}/></div><span className="entertainment-kicker">RIDDLE ME THIS</span><h3>{puzzle.q}</h3><form onSubmit={e=>{e.preventDefault();submitPuzzle();}}><input value={puzzleAnswer} onChange={e=>{setPuzzleAnswer(e.target.value);setPuzzleFeedback(null);setPuzzleSolved(false);}} placeholder="Type your answer..." aria-label="Puzzle answer"/><button type="submit">Check answer</button></form>{showHint && <p className="puzzle-hint">Hint: {puzzle.hint}</p>}{puzzleFeedback === 'correct' && <div className="puzzle-success"><Check size={16}/> That's it! You solved the riddle.</div>}{puzzleFeedback === 'wrong' && <div className="puzzle-error" role="status">Not quite. That's not the answer — try again or use a hint.</div>}{puzzleFeedback === 'empty' && <div className="puzzle-error" role="status">Please type an answer first.</div>}{!puzzleSolved && <button className="puzzle-hint-btn" onClick={()=>setShowHint(true)}>Need a hint?</button>}<button className="puzzle-next" onClick={nextPuzzle}>Next riddle <ChevronRight size={15}/></button></div>
    </div>}
    {!showLeaderboard && startedByGame.fun && game === 'fun' && <div className={'entertainment-panel' + (roundEndedByGame.fun ? ' round-ended' : '')}>
      <div className="game-panel-heading"><div><span className="entertainment-kicker">THE COMMUNITY DECIDES</span><h2>Community <em>Fun Zone</em></h2><p>Quick polls, player challenges and good vibes.</p></div><div className="game-score"><small>YOUR VOTE</small><b>{pollVote === null ? '—' : '✓'}</b></div></div>
      <div className="fun-grid">
        <div className="poll-card"><span className="entertainment-kicker">COMMUNITY POLL</span><h3>{poll.q}</h3>{poll.opts.map((v,i)=><button key={v} className={pollVote === i ? 'voted' : ''} disabled={pollVote !== null} onClick={()=>votePoll(i)}>{v}{pollVote === i && <Check size={15}/>}</button>)}{pollVote !== null && <small>Vote saved on this device for this session.</small>}<button className="poll-next" onClick={()=>{setPollIndex(v=>v+1);setPollVote(null);}}>Next poll <ChevronRight size={14}/></button></div>
        <div className="challenge-card"><span className="entertainment-kicker">PLAYER CHALLENGE</span><div className="challenge-icon"><Award size={24}/></div><h3>Today's good-vibes challenge</h3><p>{challenges[challengeIndex % challenges.length]}</p><button onClick={()=>setChallengeIndex(v=>v+1)}>Get another challenge <RefreshCw size={14}/></button></div>
      </div>
      <p className="game-footnote"><MessageCircle size={14}/> Share your poll choice or challenge response in Community Chat.</p>
    </div>}
  </section>;
}
function ShieldIcon(){return <span className="entertainment-shield">✓</span>}
