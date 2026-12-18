import { useState } from 'react';

const MONEY_SENDER_URL = 'https://moneysender.onrender.com/client';

export default function MoneySender() {
  const [loadError, setLoadError] = useState(false);

  return (
    <section className="money-sender-embed-page">
      <div className="ms-embed-shell">
        <iframe
          className="ms-embedded-app"
          src={MONEY_SENDER_URL}
          title="Money Sender"
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          allow="clipboard-read; clipboard-write"
          onError={() => setLoadError(true)}
        />
        {loadError && (
          <div className="ms-embed-error">
            Money Sender could not load inside this page. The provider may block embedding.
          </div>
        )}
      </div>
    </section>
  );
}
