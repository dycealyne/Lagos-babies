import { ExternalLink } from 'lucide-react';

const MONEY_SENDER_URL = 'https://moneysender.onrender.com/client';

export default function MoneySender() {
  return (
    <section className="money-sender-redirect" style={{ width: '100%', minHeight: '80vh', display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h1 style={{ margin: 0 }}>Money Sender</h1>
          <p style={{ margin: '6px 0 0' }}>Securely use the Money Sender service.</p>
        </div>
        <a href={MONEY_SENDER_URL} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
          Open Money Sender directly <ExternalLink size={16} />
        </a>
      </div>
      <iframe
        title="Money Sender service"
        src={MONEY_SENDER_URL}
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        style={{ width: '100%', minHeight: '75vh', flex: '1', border: '1px solid var(--border, #333)', borderRadius: '12px', background: 'var(--surface, #111)' }}
        allow="clipboard-read; clipboard-write"
      />
      <p style={{ margin: 0, fontSize: '0.9rem', opacity: 0.8 }}>
        If the service does not load inside this frame, use “Open Money Sender directly” above.
      </p>
    </section>
  );
}
