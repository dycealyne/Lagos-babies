import { ArrowUpRight } from 'lucide-react';

const MONEY_SENDER_URL = 'https://moneysender.onrender.com/client';

export default function MoneySender() {
  return (
    <section className="money-sender-link-page">
      <div className="ms-card">
        <div className="ms-card-heading">
          <ArrowUpRight size={22} />
          <div>
            <h2>Money Sender</h2>
            <p>Open the original Money Sender service with its full, unchanged interface.</p>
          </div>
        </div>
        <a className="primary-btn" href={MONEY_SENDER_URL}>
          Open Money Sender <ArrowUpRight size={17} />
        </a>
      </div>
    </section>
  );
}
