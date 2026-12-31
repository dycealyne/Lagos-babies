import { Component, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { auth, api, ws, supabase } from './supabase-client';
import EventsPage from './EventsPage';
import EntertainmentPage from './EntertainmentPage';
import {
  Activity,
  Award,
  Camera,
  Check,
  ChevronRight,
  Coins,
  Crown,
  Gift,
  Home,
  LogOut,
  MapPin,
  Menu,
  MessageCircle,
  Search,
  Send,
  Settings,
  Heart,
  UserRound,
  Shield,
  Sparkles,
  Trophy,
  WalletCards,
  Users,
  X,
} from 'lucide-react';

type Player = {
  id: string;
  username: string;
  gender: string;
  location: string;
  avatarUrl: string;
  points: number;
  createdAt: number;
  lastClaimDate?: string;
  profileComplete?: boolean;
  role?: 'player' | 'admin' | 'owner';
  isSuspended?: boolean;
};
type ActivityRow = { player_id: string; username: string; avatar_url: string; score: number; active_days: number; chat_count: number; event_count: number; first_place: boolean };
type ChatMessage = {
  id: string;
  userId: string;
  username: string;
  avatarUrl: string;
  text: string;
  createdAt: number;
};
const medals = [
  { name: 'Bronze', color: '#bd8054' },
  { name: 'Silver', color: '#c5ced8' },
  { name: 'Gold', color: '#f4c95d' },
  { name: 'Platinum', color: '#8dd8e8' },
  { name: 'Diamond', color: '#9b8cff' },
  { name: 'Elite', color: '#ff7bc5' },
  { name: 'Legend', color: '#ff9c53' },
];
function toRoman(value: number) {
  const numerals: [number, string][] = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let number = value;
  let result = '';
  for (const [amount, numeral] of numerals) {
    while (number >= amount) {
      result += numeral;
      number -= amount;
    }
  }
  return result;
}
function medalFor(points: number) {
  const safePoints = Math.max(0, points);
  let rankIndex = 0;
  let rankMin = 0;
  let nextPromotionCost = 50;

  // Each promotion costs 20 points more than the previous promotion.
  while (safePoints >= rankMin + nextPromotionCost) {
    rankMin += nextPromotionCost;
    rankIndex += 1;
    nextPromotionCost += 20;
  }

  const medalIndex = rankIndex % medals.length;
  const series = Math.floor(rankIndex / medals.length) + 1;
  const base = medals[medalIndex];
  const nextIndex = (medalIndex + 1) % medals.length;
  const nextSeries = series + (nextIndex === 0 ? 1 : 0);
  const suffix = ' ' + toRoman(series);
  const nextSuffix = ' ' + toRoman(nextSeries);

  return {
    ...base,
    name: base.name + suffix,
    min: rankMin,
    nextMin: rankMin + nextPromotionCost,
    nextName: medals[nextIndex].name + nextSuffix,
  };
}
function initials(name = 'LB') {
  return String(name || 'LB').slice(0, 2).toUpperCase();
}

class EntertainmentErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; message: string }> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Entertainment Lounge render error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <section className="entertainment-page">
          <div className="entertainment-panel">
            <span className="entertainment-kicker">ENTERTAINMENT LOUNGE</span>
            <h2>This section hit a problem.</h2>
            <p>The rest of Lagos Babies is still available. Please reload this section and try again.</p>
            <p role="status">{this.state.message}</p>
            <button type="button" onClick={() => window.location.reload()}>Reload page</button>
          </div>
        </section>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [user, setUser] = useState<any>(null);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [installBannerVisible, setInstallBannerVisible] = useState(false);
  const [player, setPlayer] = useState<Player | null>(null);
  const syncPlayerPoints = useCallback((points: number) => setPlayer(current => current ? { ...current, points } : current), []);
  const [players, setPlayers] = useState<Player[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [weeklyActivity, setWeeklyActivity] = useState<ActivityRow[]>([]);
  const [tab, setTab] = useState('home');
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { if (tab === 'activity' && user) api.get('/api/activity').then(r => setWeeklyActivity(r.data.activity || [])).catch(e => setNotice(e?.message || 'Could not load weekly activity.')); }, [tab, user]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [verificationMode, setVerificationMode] = useState(false);
  const [verificationCode, setVerificationCode] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [search, setSearch] = useState('');
  const [chatText, setChatText] = useState('');
  const [profileOpen, setProfileOpen] = useState(false);
  const [username, setUsername] = useState('');
  const [gender, setGender] = useState('Prefer not to say');
  const [location, setLocation] = useState('');
  const [avatarData, setAvatarData] = useState('');
  const socketRef = useRef<any>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event);
      setInstallBannerVisible(true);
    };
    const handleInstalled = () => {
      setInstallPrompt(null);
      setInstallBannerVisible(false);
      setNotice('Lagos Babies has been installed successfully.');
    };
    window.addEventListener('beforeinstallprompt', handleInstallPrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  async function installApp() {
    if (!installPrompt) return;
    installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice?.outcome === 'accepted') setInstallBannerVisible(false);
    setInstallPrompt(null);
  }

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  async function loadCommunity() {
    const [p, c] = await Promise.all([
      api.get('/api/players'),
      api.get('/api/chat'),
    ]);
    setPlayers(p.data.players || []);
    setMessages(c.data.messages || []);
  }
  async function startSession(current: any) {
    setUser(current);
    const response = await api.post('/api/session', {});
    setPlayer(response.data.player);
    setUsername(
      response.data.player.username ||
        current.name ||
        current.email?.split('@')[0] ||
        'New Player'
    );
    setGender(response.data.player.profileComplete ? (response.data.player.gender || '') : '');
    setLocation(response.data.player.location || '');
    if (!response.data.player.isSuspended) await loadCommunity();
    setLoading(false);
  }
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(event => {
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true);
        setLoading(false);
      }
    });
    return () => subscription.unsubscribe();
  }, []);
  useEffect(() => {
    let active = true;
    auth
      .getUser()
      .then(async current => {
        if (!active) return;
        if (current) await startSession(current);
        else setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!user || player?.isSuspended) return;
    const conn = ws.connect();
    socketRef.current = conn;
    conn.onMessage((message: any) => {
      if (
        message?.type === 'entity.update' &&
        message.payload?.entity_type === 'chat' &&
        message.payload?.entity_id === 'lobby'
      ) {
        const incoming = message.payload.data as ChatMessage;
        setMessages(old =>
          old.some(m => m.id === incoming.id)
            ? old
            : [...old, incoming].slice(-100)
        );
      }
    });
    conn.ready
      .then(() =>
        api.post('/api/subscriptions', {
          entity_type: 'chat',
          entity_id: 'lobby',
          connection_id: conn.connectionId,
        })
      )
      .catch(() =>
        setNotice(
          'Live chat connection unavailable. You can still refresh messages.'
        )
      );
    return () => {
      conn.disconnect();
      socketRef.current = null;
    };
  }, [user?.userId, player?.isSuspended]);
  const medal = useMemo(() => medalFor(player?.points || 0), [player?.points]);
  const filteredPlayers = players
    .filter(p => p.username.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => b.points - a.points);
  async function changePlayerSuspension(target: Player, suspend: boolean) {
    if (!player || !['admin', 'owner'].includes(player.role || '')) return;
    const action = suspend ? 'suspend' : 'restore access for';
    if (!window.confirm('Are you sure you want to ' + action + ' ' + target.username + '?')) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('set_player_suspension', { target_player_id: target.id, suspend });
      if (error) throw error;
      await loadCommunity();
      setNotice(suspend ? target.username + ' has been suspended.' : target.username + ' has been restored.');
    } catch (e: any) { setNotice(e?.message || 'Could not update this account.'); }
    finally { setBusy(false); }
  }
  async function changeAdminRole(target: Player, makeAdmin: boolean) {
    if (player?.role !== 'owner') return;
    const action = makeAdmin ? 'appoint this player as an admin' : 'remove this admin';
    if (!window.confirm('Are you sure you want to ' + action + '?')) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('set_player_admin', { target_player_id: target.id, make_admin: makeAdmin });
      if (error) throw error;
      await loadCommunity();
      setNotice(makeAdmin ? target.username + ' is now an admin.' : target.username + ' is no longer an admin.');
    } catch (e: any) {
      setNotice(e?.message || 'Could not update this player role. Please try again.');
    } finally { setBusy(false); }
  }
  async function saveProfile() {
    if (!username.trim() || !gender || !location.trim()) {
      setNotice('Please complete your username, gender and location.');
      return;
    }
    setBusy(true);
    try {
      const result = await api.put('/api/profile', {
        username: username.trim(),
        gender,
        location: location.trim(),
        avatarData,
      });
      setPlayer(result.data.player);
      setGender(result.data.player.gender || '');
      setAvatarData('');
      setProfileOpen(false);
      await loadCommunity();
      setNotice('Your player profile has been updated.');
    } catch {
      setNotice('Could not save your profile. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  async function claimDaily() {
    setBusy(true);
    try {
      const result = await api.post('/api/daily-claim', {});
      setPlayer(result.data.player);
      await loadCommunity();
      setNotice(
        result.data.claimed
          ? '10 points added to your wallet. Come back tomorrow!'
          : 'You have already claimed today. See you tomorrow!'
      );
    } catch (e: any) {
      setNotice(
        e?.response?.data?.error || 'Daily claim failed. Please try again.'
      );
    } finally {
      setBusy(false);
    }
  }
  async function sendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!chatText.trim()) return;
    try {
      const result = await api.post('/api/chat', { text: chatText.trim() });
      setMessages(old => [...old, result.data.message].slice(-100));
      setChatText('');
    } catch {
      setNotice('Message could not be sent.');
    }
  }
  async function logout() {
    await auth.signOut();
    setUser(null);
    setPlayer(null);
    setPlayers([]);
    setMessages([]);
    setTab('home');
  }
  async function login(e: React.FormEvent) {
    e.preventDefault();
    if (loginPassword.length < 8) {
      setNotice('Your password must contain at least 8 characters.');
      return;
    }
    setBusy(true);
    try {
      if (authMode === 'signup') {
        const result = await auth.signUpWithPassword(loginEmail, loginPassword);
        if (result.session) {
          const current = await auth.getUser();
          if (current) await startSession(current);
        } else {
          setVerificationMode(true);
          setVerificationCode('');
          setNotice('Enter the six-digit confirmation code sent to your email.');
        }
      } else {
        await auth.signInWithPassword(loginEmail, loginPassword);
        const current = await auth.getUser();
        if (current) await startSession(current);
      }
    } catch (e: any) {
      setNotice(e?.message || (authMode === 'login' ? 'Could not log in. Check your email and password.' : 'Could not create your account.'));
    } finally {
      setBusy(false);
    }
  }
  async function verifySignupCode(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(verificationCode.trim())) {
      setNotice('Enter the six-digit code from your email.');
      return;
    }
    setBusy(true);
    try {
      await auth.verifySignupCode(loginEmail, verificationCode.trim());
      setVerificationMode(false);
      setVerificationCode('');
      setLoginPassword('');
      const current = await auth.getUser();
      if (current) await startSession(current);
      else {
        setAuthMode('login');
        setNotice('Email confirmed. You can now log in with your password.');
      }
    } catch (e: any) {
      setNotice(e?.message || 'That code could not be verified. Check it and try again.');
    } finally {
      setBusy(false);
    }
  }
  async function resendSignupCode() {
    setBusy(true);
    try {
      await auth.resendSignupCode(loginEmail);
      setNotice('A new confirmation code has been sent to your email.');
    } catch (e: any) {
      setNotice(e?.message || 'Could not resend the confirmation code. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  async function sendPasswordReset(email = loginEmail) {
    setBusy(true);
    try {
      await auth.sendPasswordReset(email);
      setNotice('Password setup link sent. Check your email and follow the link to create your password.');
    } catch (e: any) {
      setNotice(e?.message || 'Could not send the password setup link.');
    } finally {
      setBusy(false);
    }
  }
  async function saveNewPassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword.length < 8) {
      setNotice('Your password must contain at least 8 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setNotice('The passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await auth.updatePassword(newPassword);
      setRecoveryMode(false);
      setNewPassword('');
      setConfirmNewPassword('');
      const current = await auth.getUser();
      if (current) await startSession(current);
      setNotice('Your password has been saved successfully.');
    } catch (e: any) {
      setNotice(e?.message || 'Could not update your password. Please try the email link again.');
    } finally {
      setBusy(false);
    }
  }
  function chooseAvatar(file?: File) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setNotice('Choose an image file.');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setNotice('Please choose an image smaller than 3 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () =>
      setAvatarData(String(reader.result || '').split(',')[1] || '');
    reader.readAsDataURL(file);
  }
  if (loading)
    return (
      <div className="loading-screen">
        <div className="brand-mark">LB</div>
        <div className="loader"></div>
        <p>Entering Lagos Babies...</p>
      </div>
    );
  if (user && player?.isSuspended)
    return (
      <main className="welcome-screen">
        <section className="auth-card" style={{ maxWidth: 520, margin: '12vh auto', textAlign: 'center' }}>
          <div className="brand-mark" style={{ margin: '0 auto 24px' }}>LB</div>
          <h1>Account <em>Suspended</em></h1>
          <p>Your Lagos Babies account is temporarily suspended. You can sign in, but access to all community features is paused until an administrator restores your account.</p>
          <p>Please contact the Lagos Babies team if you need help.</p>
          <button className="primary-btn" onClick={logout}>Log out</button>
        </section>
      </main>
    );
  if (verificationMode)
    return (
      <main className="welcome-screen">
        <section className="auth-card" style={{ maxWidth: 480, margin: '12vh auto' }}>
          <div className="auth-intro">
            <strong>Verify your email</strong>
            <span>Enter the six-digit code sent to {loginEmail} to activate your Lagos Babies account.</span>
          </div>
          <form className="login-form" onSubmit={verifySignupCode}>
            <label className="auth-label" htmlFor="signup-verification-code">EMAIL VERIFICATION CODE</label>
            <input
              id="signup-verification-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={verificationCode}
              onChange={e => setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="Enter 6-digit code"
              required
            />
            <button className="primary-btn" type="submit" disabled={busy || verificationCode.length !== 6}>
              {busy ? 'Verifying...' : 'Verify email'} <ChevronRight size={18} />
            </button>
          </form>
          <button className="text-link" type="button" disabled={busy} onClick={resendSignupCode}>Resend code</button>
          <button className="text-link" type="button" disabled={busy} onClick={() => { setVerificationMode(false); setAuthMode('signup'); setVerificationCode(''); }}>Back to sign up</button>
          {notice && <p>{notice}</p>}
        </section>
      </main>
    );
  if (recoveryMode)
    return (
      <main className="welcome-screen">
        <section className="auth-card" style={{ maxWidth: 480, margin: '12vh auto' }}>
          <div className="auth-intro">
            <strong>Set your new password</strong>
            <span>Choose a password of at least 8 characters for your Lagos Babies account.</span>
          </div>
          <form className="login-form" onSubmit={saveNewPassword}>
            <label className="auth-label" htmlFor="new-password">NEW PASSWORD</label>
            <input id="new-password" type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} autoComplete="new-password" minLength={8} required />
            <label className="auth-label" htmlFor="confirm-new-password">CONFIRM PASSWORD</label>
            <input id="confirm-new-password" type="password" value={confirmNewPassword} onChange={e => setConfirmNewPassword(e.target.value)} autoComplete="new-password" minLength={8} required />
            <button className="primary-btn" type="submit" disabled={busy}>{busy ? 'Saving password...' : 'Save password'} <ChevronRight size={18} /></button>
          </form>
          {notice && <p>{notice}</p>}
        </section>
      </main>
    );
  if (!user || !player)
    return (
      <main className="welcome-screen">
        <div className="welcome-glow"></div>
        <nav className="welcome-nav">
          <div className="brand">
            <span className="brand-mark">LB</span>
            <span>
              LAGOS <b>BABIES</b>
            </span>
          </div>
          <span className="live-pill">
            <i /> THE CITY IS ALIVE
          </span>
        </nav>
        <section className="welcome-content">
          <div className="eyebrow">
            <Sparkles size={14} /> THE OFFICIAL LAGOS LIFE COMMUNITY
          </div>
          <h1>
            Your city.
            <br />
            <em>Your people.</em>
            <br />
            Your legacy.
          </h1>
          <p className="welcome-copy">
            Meet the players, build your name, collect points and rise through
            the medals. Lagos is calling.
          </p>
          <section className="auth-card" aria-label="Account access">
            <div className="auth-tabs" role="tablist" aria-label="Choose account action">
              <button type="button" role="tab" aria-selected={authMode === 'login'} className={authMode === 'login' ? 'active' : ''} onClick={() => { setAuthMode('login'); setLoginPassword(''); }}>
                Log In
              </button>
              <button type="button" role="tab" aria-selected={authMode === 'signup'} className={authMode === 'signup' ? 'active' : ''} onClick={() => { setAuthMode('signup'); setLoginPassword(''); }}>
                Sign Up
              </button>
            </div>
            <form className="login-form" onSubmit={login}>
              <div className="auth-intro">
                <strong>{authMode === 'login' ? 'Welcome back' : 'Join Lagos Babies'}</strong>
                <span>{authMode === 'login' ? 'Log in with your email and password.' : 'Create your player account with an email and password.'}</span>
              </div>
              <label className="auth-label" htmlFor="auth-email">EMAIL ADDRESS</label>
              <input id="auth-email" type="email" value={loginEmail} onChange={e => setLoginEmail(e.target.value)} placeholder="Enter your email address" autoComplete="email" required />
              <label className="auth-label" htmlFor="auth-password">PASSWORD</label>
              <input id="auth-password" type="password" value={loginPassword} onChange={e => setLoginPassword(e.target.value)} placeholder="At least 8 characters" autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} minLength={8} required />
              <button className="primary-btn" type="submit" disabled={busy}>
                {busy ? 'Please wait...' : authMode === 'login' ? 'Log in' : 'Create account'} <ChevronRight size={18} />
              </button>
              {authMode === 'login' && <button className="text-link" type="button" disabled={busy} onClick={() => sendPasswordReset()}>Forgot password? Set or reset it by email</button>}
            </form>
          </section>
          <div className="welcome-perks">
            <span>
              <Gift size={16} /> 100 welcome points
            </span>
            <span>
              <Coins size={16} /> 10 daily points
            </span>
            <span>
              <Shield size={16} /> Your own profile
            </span>
          </div>
        </section>
        <div className="welcome-art">
          <div className="orbit orbit-one"></div>
          <div className="orbit orbit-two"></div>
          <div className="city-disc">
            <span>LB</span>
            <small>LAGOS BABIES</small>
          </div>
          <div className="float-tag tag-one">
            <Crown size={15} /> RISE TO ELITE
          </div>
          <div className="float-tag tag-two">
            <Coins size={15} /> 100 POINTS
          </div>
        </div>
        <footer className="welcome-foot">
          A COMMUNITY BUILT BY PLAYERS, FOR PLAYERS <span>✦</span> LAGOS,
          NIGERIA
        </footer>
        {notice && (
          <div className="toast">
            {notice}
            <button onClick={() => setNotice('')}>
              <X size={14} />
            </button>
          </div>
        )}
      </main>
    );

  const avatar = player.avatarUrl;
  const avatarStyle = {
    borderColor: medal.color,
    boxShadow: `0 0 0 3px ${medal.color}22, 0 0 22px ${medal.color}55`,
  };
  return (
    <div className="app-shell">
      {installBannerVisible && installPrompt && (
        <div className="install-banner">
          <div className="install-banner-copy"><b>Install Lagos Babies</b><span>Add the community to your home screen for quick access.</span></div>
          <button className="install-action" onClick={installApp}>Install app</button>
          <button className="install-dismiss" aria-label="Dismiss install prompt" onClick={() => setInstallBannerVisible(false)}>×</button>
        </div>
      )}
      {menuOpen && <button className="sidebar-backdrop" aria-label="Close navigation menu" onClick={() => setMenuOpen(false)} />}
      <aside className={`sidebar${menuOpen ? ' sidebar-open' : ''}`}>
        <button className="mobile-menu-close" aria-label="Close navigation menu" onClick={() => setMenuOpen(false)}><X size={20} /></button>
        <div className="brand">
          <span className="brand-mark">LB</span>
          <span>
            LAGOS <b>BABIES</b>
          </span>
        </div>
        <div className="side-label">YOUR SPACE</div>
        <nav className="side-nav">
          {[
            ['home', 'Home', Home],
            ['activity', 'Weekly activity & giveaway', Trophy],
            ['events', 'Events', Activity],
            ['entertainment', 'Entertainment Lounge', Sparkles],
            ['chat', 'Community chat', MessageCircle],
            ['players', 'All players', Users],
            ['ranks', 'Leaderboard', Trophy],
            ['money-sender', 'Money Sender', WalletCards],
            ['appreciation', 'Appreciation', Heart],
            ['profile', 'My profile', UserRound],
            ['settings', 'Settings', Settings],
            ...(['admin', 'owner'].includes(player.role || '') ? [['management', 'Player management', Users]] : []),
            ...(player.role === 'owner' ? [['admins', 'Admin management', Shield]] : []),
          ].map(([id, label, Icon]: any) => (
            <button
              key={id}
              className={tab === id || (id === 'profile' && profileOpen) ? 'active' : ''}
              onClick={() => { if (id === 'profile') setProfileOpen(true); else setTab(id); setMenuOpen(false); }}
            >
              <Icon size={18} />
              <span>{label}</span>
              {id === 'chat' && <i className="nav-live" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="mini-player">
            <div className="avatar small" style={avatarStyle}>
              {avatar ? <img src={avatar} /> : initials(player.username)}
            </div>
            <div>
              <b>{player.username}</b>
              <small>{medal.name} member</small>
            </div>
          </div>
          <button className="side-logout" onClick={logout}>
            <LogOut size={16} /> Log out
          </button>
          <div className="side-foot">LAGOS BABIES © 2026</div>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <button className="mobile-menu-toggle" aria-label="Open navigation menu" onClick={() => setMenuOpen(true)}><Menu size={21} /></button>
          <div>
            <span className="breadcrumb">LAGOS BABIES</span>
            <span className="crumb-divider">/</span>
            <span className="crumb-current">
              {tab === 'home'
                ? 'Dashboard'
                : tab === 'events'
                  ? 'Events'
                  : tab === 'entertainment'
                    ? 'Entertainment Lounge'
                    : tab === 'chat'
                  ? 'Community chat'
                  : tab === 'players'
                    ? 'Player directory'
                    : tab === 'ranks'
                      ? 'Leaderboard'
                      : tab === 'activity'
                        ? 'Weekly player activity'
                        : tab === 'appreciation'
                        ? 'Appreciation'
                        : tab === 'admins'
                          ? 'Admin management'
                          : 'Settings'}
            </span>
          </div>
          <div className="top-actions">
            <span className="online-chip">
              <i /> COMMUNITY LIVE
            </span>
            <button
              className="profile-trigger"
              onClick={() => setProfileOpen(true)}
            >
              <div className="avatar tiny" style={avatarStyle}>
                {avatar ? <img src={avatar} /> : initials(player.username)}
              </div>
              <span>{player.username}</span>
              <ChevronRight size={14} />
            </button>
          </div>
        </header>
        <div className="page-content">
          {tab === 'money-sender' && (
            <section className="money-sender-coming-soon">
              <div className="money-sender-coming-soon-icon"><WalletCards size={30} /></div>
              <span className="money-sender-coming-soon-label">COMING SOON</span>
              <h1>Money Sender</h1>
              <small>Temporarily unavailable to all players. No transfers can be started here yet.</small>
            </section>
          )}
          {tab === 'home' && (
            <>
              <section className="hero-card">
                <div className="hero-copy">
                  <div className="eyebrow">
                    <Sparkles size={13} /> WELCOME TO YOUR CITY
                  </div>
                  <h1>
                    What’s good,
                    <br />
                    <em>{player.username}?</em>
                  </h1>
                  <p>
                    Your Lagos story is just getting started. Make every point
                    count.
                  </p>
                  <button
                    className="hero-btn"
                    onClick={() => setTab('players')}
                  >
                    Explore the community <ChevronRight size={16} />
                  </button>
                </div>
                <div className="hero-emblem">
                  <div className="hero-ring">
                    <span>LB</span>
                    <small>EST. LAGOS</small>
                  </div>
                  <div className="hero-spark">✦</div>
                </div>
                <div className="hero-watermark">LAGOS</div>
              </section>
              <div className="section-heading">
                <div>
                  <span className="section-kicker">YOUR PROGRESS</span>
                  <h2>Player overview</h2>
                </div>
                <span className="date-stamp">
                  <Activity size={14} /> YOUR ACCOUNT IS ACTIVE
                </span>
              </div>
              <section className="stats-grid">
                <article className="stat-card points-card">
                  <div className="stat-top">
                    <span>POINTS WALLET</span>
                    <Coins size={17} />
                  </div>
                  <strong>{player.points.toLocaleString()}</strong>
                  <small>Available reward points</small>
                  <div className="stat-bottom">
                    <span>✦ LAGOS CURRENCY</span>
                    <span>+10 DAILY</span>
                  </div>
                </article>
                <article className="stat-card">
                  <div className="stat-top">
                    <span>YOUR MEDAL</span>
                    <Award size={17} />
                  </div>
                  <div className="medal-stat" style={{ color: medal.color }}>
                    {medal.name}
                  </div>
                  <small>Your current player status</small>
                  <div className="medal-line">
                    <span
                      style={{
                        width: `${Math.min(100, ((player.points - medal.min) / (medal.nextMin - medal.min)) * 100)}%`,
                        background: medal.color,
                      }}
                    />
                  </div>
                  <div className="stat-bottom">
                    <span>
                      {medal.nextMin - player.points +
                        ' TO ' + medal.nextName.toUpperCase()}
                    </span>
                  </div>
                </article>
                <article className="stat-card">
                  <div className="stat-top">
                    <span>COMMUNITY</span>
                    <Users size={17} />
                  </div>
                  <strong>{players.length.toLocaleString()}</strong>
                  <small>Registered players</small>
                  <div className="stat-bottom">
                    <span>✦ ONE CITY, ONE FAMILY</span>
                    <span>VIEW ALL ↗</span>
                  </div>
                </article>
              </section>
              <section className="daily-card">
                <div className="daily-icon">
                  <Gift size={24} />
                </div>
                <div className="daily-copy">
                  <span className="section-kicker">YOUR DAILY DROP</span>
                  <h3>10 points. Every single day.</h3>
                  <p>
                    Check in, claim your points and keep climbing the ranks.
                  </p>
                </div>
                <button
                  className="claim-btn"
                  onClick={claimDaily}
                  disabled={busy}
                >
                  {busy ? 'Please wait' : 'Claim 10 points'}{' '}
                  <ChevronRight size={16} />
                </button>
              </section>
              <div className="section-heading lower">
                <div>
                  <span className="section-kicker">THE CITY'S FINEST</span>
                  <h2>Top players</h2>
                </div>
                <button className="text-link" onClick={() => setTab('ranks')}>
                  Full leaderboard <ChevronRight size={15} />
                </button>
              </div>
              <PlayerStrip
                players={players
                  .slice()
                  .sort((a, b) => b.points - a.points)
                  .slice(0, 4)}
              />
            </>
          )}
          {tab === 'events' && (
            <EventsPage role={player.role || 'player'} />
          )}
          {tab === 'entertainment' && <EntertainmentErrorBoundary><EntertainmentPage /></EntertainmentErrorBoundary>}
          {tab === 'appreciation' && (
            <section className="tribute-page">
              <div className="tribute-hero">
                <span className="section-kicker"><Heart size={13}/> BUILT WITH VISION. POWERED BY COMMUNITY.</span>
                <h1>A little love.<br/><em>A lot of gratitude.</em></h1>
                <p>Great communities begin with people who believe in bringing others together. Today, Lagos Babies celebrates the people behind the vision.</p>
                <div className="tribute-stars">✦　✧　✦</div>
              </div>
              <div className="tribute-grid">
                <article className="tribute-card">
                  <div className="tribute-icon"><Crown size={25}/></div>
                  <span className="section-kicker">THE WORLD OF LAGOS LIFE</span>
                  <h2>SHALOM</h2>
                  <h3>Founder of Vatar (Lagos Life)</h3>
                  <p>With deep respect and sincere appreciation, we celebrate SHALOM for the vision behind Vatar (Lagos Life). Thank you for creating a world where players can connect, build friendships, share experiences and make unforgettable memories.</p>
                  <p>Your creativity and leadership have helped bring a vibrant community to life. We recognise the effort behind the platform and celebrate the opportunity it gives people to come together.</p>
                  <div className="tribute-signoff">WITH RESPECT & GRATITUDE <span>✦</span></div>
                </article>
                <article className="tribute-card suzzie-card">
                  <div className="tribute-icon"><Heart size={25}/></div>
                  <span className="section-kicker">THE HEART OF OUR GROUP</span>
                  <h2>Suzzie</h2>
                  <h3>Founder of Lagos Babies Group</h3>
                  <p>To Suzzie, our heartfelt love and appreciation. Thank you for founding Lagos Babies and giving our members a place to belong, interact, support one another and create beautiful memories.</p>
                  <p>Your care, dedication and the community you have built mean so much. May Lagos Babies continue to grow in unity, friendship, joy and unforgettable moments.</p>
                  <div className="tribute-signoff">LOVE FROM THE LAGOS BABIES FAMILY <span>♥</span></div>
                </article>
              </div>
              <div className="tribute-footer">TO THE PEOPLE WHO MAKE COMMUNITY MEAN SOMETHING <span>— THANK YOU.</span></div>
            </section>
          )}
          {tab === 'activity' && (
            <section className="admin-page weekly-active-page">
              <div className="weekly-active-heading">
                <div className="weekly-active-title">
                  <span className="weekly-active-kicker"><Trophy size={14}/> WEEKLY COMMUNITY SPOTLIGHT</span>
                  <h1>Top <em>Active</em></h1>
                  <p>Celebrating the players bringing the community to life.</p>
                </div>
                <div className="weekly-active-total"><span>PLAYERS</span><b>{weeklyActivity.length.toString().padStart(2, '0')}</b><small>THIS WEEK</small></div>
              </div>
              <div className="weekly-active-list">
                {weeklyActivity.map((p, i) => (
                  <article key={p.player_id} className={`weekly-active-row weekly-place-${i + 1}`}>
                    <span className="weekly-active-number">{String(i + 1).padStart(2, '0')}</span>
                    {i < 3 && <span className={`weekly-active-medal weekly-medal-${i + 1}`} role="img" aria-label={i === 0 ? 'First place' : i === 1 ? 'Second place' : 'Third place'}>{i === 0 ? '♛' : i === 1 ? '✦' : '✧'}</span>}
                    <div className="weekly-active-avatar">{p.avatar_url ? <img src={p.avatar_url} alt="" /> : initials(p.username)}</div>
                    <div className="weekly-active-player"><b>{p.username}</b><small>{i === 0 ? 'WEEKLY CHAMPION' : i === 1 ? 'RUNNER UP' : i === 2 ? 'THIRD PLACE' : 'COMMUNITY PLAYER'}</small></div>
                    <div className="weekly-active-rating"><b>{Number(p.score ?? p.active_days).toLocaleString()}</b><small>RATING</small></div>
                  </article>
                ))}
                {weeklyActivity.length === 0 && <div className="weekly-active-empty"><Trophy size={28}/><b>The spotlight is waiting</b><span>Player activity will appear here as the week unfolds.</span></div>}
              </div>
            </section>
          )}
          {tab === 'management' && ['admin', 'owner'].includes(player.role || '') && (
            <section className="admin-page">
              <div className="directory-heading"><div><span className="section-kicker">ACCOUNT CONTROL</span><h1>Player <em>management</em></h1><p>Find registered players and suspend or restore access.</p></div><div className="directory-count"><Users size={18}/><b>{players.length}</b><span>ACCOUNTS</span></div></div>
              <div className="search-bar"><Search size={18}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by username..."/></div>
              <div className="admin-player-list">
                {players.filter(p => p.username.toLowerCase().includes(search.toLowerCase())).map(p => (
                  <article className="admin-player-row" key={p.id}>
                    <div className="avatar admin-avatar">{p.avatarUrl ? <img src={p.avatarUrl}/> : initials(p.username)}</div>
                    <div className="admin-player-info"><b>{p.username}</b><small>{p.location || 'Location not set'}</small></div>
                    <span className={'admin-role ' + (p.role || 'player')}>{p.role || 'player'}</span>
                    <span className={'admin-role ' + (p.isSuspended ? 'suspended' : 'active')}>{p.isSuspended ? 'Suspended' : 'Active'}</span>
                    {p.role !== 'owner' && (p.role === 'player' || player.role === 'owner') && <button className={p.isSuspended ? 'admin-promote' : 'admin-remove'} disabled={busy || p.id === player.id} onClick={() => changePlayerSuspension(p, !p.isSuspended)}>{p.isSuspended ? 'Restore access' : 'Suspend'}</button>}
                  </article>
                ))}
              </div>
            </section>
          )}
          {tab === 'admins' && player.role === 'owner' && (
            <section className="admin-page">
              <div className="directory-heading"><div><span className="section-kicker">OWNER CONTROL CENTRE</span><h1>Admin <em>management</em></h1><p>Appoint trusted players and manage who can administer Lagos Babies.</p></div><div className="directory-count"><Shield size={18}/><b>{players.filter(p => p.role === 'admin').length}</b><span>ADMINS</span></div></div>
              <div className="admin-owner-note"><Crown size={18}/><div><b>Owner account</b><span>Your owner access cannot be changed from this page.</span></div></div>
              <div className="admin-player-list">
                {players.map(p => (
                  <article className="admin-player-row" key={p.id}>
                    <div className="avatar admin-avatar">{p.avatarUrl ? <img src={p.avatarUrl}/> : initials(p.username)}</div>
                    <div className="admin-player-info"><b>{p.username}</b><small>{p.location || 'Location not set'}</small></div>
                    <span className={'admin-role ' + (p.role || 'player')}>{p.role || 'player'}</span>
                    {p.role !== 'owner' && <button className={p.role === 'admin' ? 'admin-remove' : 'admin-promote'} disabled={busy} onClick={() => changeAdminRole(p, p.role !== 'admin')}>{p.role === 'admin' ? 'Remove admin' : 'Make admin'}</button>}
                  </article>
                ))}
              </div>
            </section>
          )}
          {tab === 'settings' && (
            <section className="settings-page">
              <div className="directory-heading"><div><span className="section-kicker">YOUR ACCOUNT, YOUR CONTROL</span><h1>Account <em>settings</em></h1><p>Manage your profile and keep your sign-in secure.</p></div></div>
              <article className="settings-card">
                <div className="settings-card-icon"><Shield size={20}/></div>
                <div className="settings-card-copy"><span className="section-kicker">ACCOUNT DETAILS</span><h3>Sign-in account</h3><p>{user.email || 'Your authenticated Lagos Babies account'}</p></div>
                <span className="settings-status">SIGNED IN</span>
              </article>
              <article className="settings-card">
                <div className="settings-card-icon"><Heart size={20}/></div>
                <div className="settings-card-copy"><span className="section-kicker">PLAYER IDENTITY</span><h3>Profile information</h3><p>Update your username, profile picture, gender and location.</p></div>
                <button className="settings-action" onClick={()=>setProfileOpen(true)}>Edit profile <ChevronRight size={15}/></button>
              </article>
              <article className="settings-card password-card">
                <div className="settings-card-icon"><Shield size={20}/></div>
                <div className="settings-card-copy"><span className="section-kicker">PASSWORD & SECURITY</span><h3>Password & sign-in</h3><p>Use a secure email link to set or reset your account password. Your player profile and points will stay saved.</p></div>
                <button className="settings-action" onClick={() => sendPasswordReset(user.email || '')} disabled={busy}>Reset password <ChevronRight size={15}/></button>
              </article>
              <article className="settings-card">
                <div className="settings-card-icon"><LogOut size={20}/></div>
                <div className="settings-card-copy"><span className="section-kicker">SESSION CONTROL</span><h3>Sign out of this device</h3><p>Your account and player progress remain saved when you log out.</p></div>
                <button className="settings-action danger-action" onClick={logout}>Log out <LogOut size={15}/></button>
              </article>
            </section>
          )}
          {tab === 'chat' && (
            <section className="chat-layout">
              <div className="chat-heading">
                <div>
                  <span className="section-kicker">THE CITY NEVER SLEEPS</span>
                  <h1>
                    Community <em>chat</em>
                  </h1>
                  <p>Talk, connect and keep the Lagos energy alive.</p>
                </div>
                <span className="online-chip">
                  <i /> LIVE ROOM
                </span>
              </div>
              <div className="chat-panel">
                <div className="chat-panel-head">
                  <div className="room-avatar">
                    <MessageCircle size={18} />
                  </div>
                  <div>
                    <b>Lagos Babies Lobby</b>
                    <small>Community conversation · Live updates</small>
                  </div>
                  <span className="room-status">
                    <i /> ACTIVE
                  </span>
                </div>
                <div className="messages">
                  {messages.length === 0 ? (
                    <div className="empty-chat">
                      <MessageCircle size={28} />
                      <b>It's quiet in here.</b>
                      <span>Start the conversation and welcome everyone.</span>
                    </div>
                  ) : (
                    messages.map(m => (
                      <div
                        className={
                          m.userId === user.userId
                            ? 'message-row own'
                            : 'message-row'
                        }
                        key={m.id}
                      >
                        <div className="avatar message-avatar">
                          {m.avatarUrl ? (
                            <img src={m.avatarUrl} />
                          ) : (
                            initials(m.username)
                          )}
                        </div>
                        <div className="message-body">
                          <div className="message-meta">
                            <b>{m.username}</b>
                            <time>
                              {new Date(m.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </time>
                          </div>
                          <div className="message-bubble">{m.text}</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
                <form className="chat-compose" onSubmit={sendMessage}>
                  <input
                    value={chatText}
                    onChange={e => setChatText(e.target.value)}
                    placeholder="Drop a message to the community..."
                    maxLength={500}
                  />
                  <button disabled={!chatText.trim()}>
                    <Send size={17} />
                  </button>
                </form>
              </div>
            </section>
          )}
          {tab === 'players' && (
            <section>
              <div className="directory-heading">
                <div>
                  <span className="section-kicker">
                    EVERY PLAYER. EVERY STORY.
                  </span>
                  <h1>
                    The player <em>directory</em>
                  </h1>
                  <p>All registered Lagos Babies members, from day one.</p>
                </div>
                <div className="directory-count">
                  <Users size={18} />
                  <b>{players.length}</b>
                  <span>PLAYERS</span>
                </div>
              </div>
              <div className="search-bar">
                <Search size={18} />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search players by username..."
                />
              </div>
              <div className="player-grid">
                {filteredPlayers.map(p => (
                  <PlayerCard key={p.id} player={p} />
                ))}
              </div>
              {filteredPlayers.length === 0 && (
                <div className="empty-state">
                  No players found. Try another username.
                </div>
              )}
            </section>
          )}
          {tab === 'ranks' && (
            <section>
              <div className="directory-heading">
                <div>
                  <span className="section-kicker">EARN YOUR PLACE</span>
                  <h1>
                    The city <em>rankings</em>
                  </h1>
                  <p>Every point takes you closer to the top.</p>
                </div>
                <div className="directory-count">
                  <Trophy size={18} />
                  <b>{players.length}</b>
                  <span>RANKED</span>
                </div>
              </div>
              <div className="ranking-list">
                {players
                  .slice()
                  .sort((a, b) => b.points - a.points)
                  .map((p, i) => (
                    <div className="rank-row" key={p.id}>
                      <span className="rank-number">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <div
                        className="avatar rank-avatar"
                        style={{ borderColor: medalFor(p.points).color }}
                      >
                        {p.avatarUrl ? (
                          <img src={p.avatarUrl} />
                        ) : (
                          initials(p.username)
                        )}
                      </div>
                      <div className="rank-person">
                        <b>{p.username}</b>
                        <small>
                          {p.location || 'Lagos'} · {medalFor(p.points).name}
                        </small>
                      </div>
                      <div
                        className="rank-medal"
                        style={{ color: medalFor(p.points).color }}
                      >
                        {medalFor(p.points).name}
                      </div>
                      <strong>
                        {p.points.toLocaleString()} <small>PTS</small>
                      </strong>
                    </div>
                  ))}
              </div>
            </section>
          )}
        </div>
      </main>
      {(profileOpen || !player.profileComplete) && (
        <div className="modal-backdrop" onClick={() => { if (player.profileComplete) setProfileOpen(false); }}>
          <section className="profile-modal" onClick={e => e.stopPropagation()}>
            {player.profileComplete && <button className="modal-close" onClick={() => setProfileOpen(false)}><X size={18} /></button>}
            <span className="section-kicker">{player.profileComplete ? 'MAKE IT YOURS' : 'WELCOME TO LAGOS BABIES'}</span>
            <h2>{player.profileComplete ? 'Your player profile' : 'Complete your player profile'}</h2>
            <p>{player.profileComplete ? "Let the community know who's behind the name." : 'Before entering the community, tell us your player details. Your 100 welcome points are waiting.'}</p>
            <div className="avatar-editor">
              <div className="avatar large" style={avatarStyle}>
                {avatarData ? (
                  <img src={'data:image/jpeg;base64,' + avatarData} />
                ) : avatar ? (
                  <img src={avatar} />
                ) : (
                  initials(player.username)
                )}
              </div>
              <button onClick={() => fileRef.current?.click()}>
                <Camera size={15} /> Change photo
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={e => chooseAvatar(e.target.files?.[0])}
              />
            </div>
            <label>
              USERNAME
              <input
                value={username}
                onChange={e => setUsername(e.target.value)}
                maxLength={24}
              />
            </label>
            <label>
              GENDER
              <select required value={gender} onChange={e => setGender(e.target.value)}>
                <option value="" disabled>Select your gender</option>
                <option>Prefer not to say</option>
                <option>Male</option>
                <option>Female</option>
                <option>Other</option>
              </select>
            </label>
            <label>
              LOCATION
              <input
                value={location}
                onChange={e => setLocation(e.target.value)}
                placeholder="e.g. Ikeja, Lagos"
                required
              />
            </label>
            <button
              className="save-profile"
              disabled={busy}
              onClick={saveProfile}
            >
              {busy ? 'Saving...' : player.profileComplete ? 'Save profile' : 'Complete profile & enter'} <Check size={16} />
            </button>
          </section>
        </div>
      )}
      {notice && (
        <div className="toast">
          {notice}
          <button onClick={() => setNotice('')}>
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

function PlayerStrip({ players }: { players: Player[] }) {
  return (
    <div className="top-player-strip">
      {players.map((p, i) => (
        <div className="strip-player" key={p.id}>
          <span className="strip-rank">0{i + 1}</span>
          <div
            className="avatar strip-avatar"
            style={{ borderColor: medalFor(p.points).color }}
          >
            {p.avatarUrl ? <img src={p.avatarUrl} /> : initials(p.username)}
          </div>
          <div>
            <b>{p.username}</b>
            <small>
              {medalFor(p.points).name} · {p.points} pts
            </small>
          </div>
        </div>
      ))}
    </div>
  );
}
function PlayerCard({ player }: { player: Player }) {
  const m = medalFor(player.points);
  return (
    <article className="player-card">
      <div className="player-card-top">
        <div
          className="avatar player-card-avatar"
          style={{ borderColor: m.color, boxShadow: `0 0 0 3px ${m.color}22` }}
        >
          {player.avatarUrl ? (
            <img src={player.avatarUrl} />
          ) : (
            initials(player.username)
          )}
        </div>
        <span
          className="player-medal"
          style={{ color: m.color, borderColor: m.color + '55' }}
        >
          {m.name}
        </span>
      </div>
      <h3>{player.username}</h3>
      <p>
        <MapPin size={13} /> {player.location || 'Location not set'}
      </p>
      <div className="player-card-foot">
        <span>{player.gender || 'Not specified'}</span>
        <b>{player.points.toLocaleString()} PTS</b>
      </div>
    </article>
  );
}
