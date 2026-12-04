import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import './landing.css';

const stages = [
  { id: 'sense', name: 'Sense the journey', title: 'Small sensor.\nA clearer picture.', text: 'An ESP32 captures temperature and humidity, then signs each observation at the source. Follow the conditions your cargo actually experienced.', detail: 'Temperature · Humidity · Device identity', icon: 'temp' },
  { id: 'verify', name: 'Verify the evidence', title: 'Trust begins\nwith a check.', text: 'The backend checks device identity, signature, freshness and replay protection before accepting a packet. The original evidence stays connected to the decision.', detail: 'Signature · Timestamp · Replay protection', icon: 'shield' },
  { id: 'settle', name: 'Apply the policy', title: 'Clear conditions.\nTraceable decisions.', text: 'A funded, active policy uses eligible post-activation evidence and a declared temperature rule. Oracle votes and transaction receipts make the local test settlement inspectable.', detail: 'Policy rules · Oracle votes · Mined receipts', icon: 'wallet' },
];

function Brand({ footer = false }) {
  return <a className={`di-brand ${footer ? 'di-brand-footer' : ''}`} href="#home" aria-label="De-Insure home"><span className="di-brand-mark"><Icon name="shield" size={25} /></span>de-insure<span className="di-brand-period">.</span></a>;
}

function useLandingMotion(root, cursor, progress, setActive) {
  useEffect(() => {
    const surface = root.current;
    document.documentElement.classList.add('di-public-page');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    let pointerFrame = 0;
    let scrollFrame = 0;
    let lastPointer;
    const drawPointer = () => {
      pointerFrame = 0;
      if (!lastPointer || !cursor.current) return;
      cursor.current.style.setProperty('--cursor-x', `${lastPointer.clientX}px`);
      cursor.current.style.setProperty('--cursor-y', `${lastPointer.clientY}px`);
    };
    const move = event => {
      if (!fine.matches || reduced.matches || event.pointerType === 'touch') return;
      lastPointer = event;
      surface.classList.add('di-cursor-on');
      cursor.current.dataset.interactive = Boolean(event.target.closest('a,button,summary'));
      if (!pointerFrame) pointerFrame = requestAnimationFrame(drawPointer);
    };
    const hide = () => {
      surface.classList.remove('di-cursor-on');
      cursor.current.dataset.pressed = 'false';
      lastPointer = null;
      cancelAnimationFrame(pointerFrame);
      pointerFrame = 0;
    };
    const press = event => {
      if (event.pointerType === 'touch') { hide(); return; }
      cursor.current.dataset.pressed = event.button === 0 ? 'true' : 'false';
    };
    const release = () => { cursor.current.dataset.pressed = 'false'; };
    const keyboard = event => { if (event.key === 'Tab') hide(); };
    const updateScroll = () => {
      scrollFrame = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      progress.current?.style.setProperty('transform', `scaleX(${max > 0 ? window.scrollY / max : 0})`);
      surface.classList.toggle('di-scrolled', window.scrollY > 30);
    };
    const scroll = () => { if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScroll); };
    const preference = () => hide();
    const reveals = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        if (!reduced.matches) entry.target.animate([
          { opacity: 0.4, transform: 'translateY(24px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ], { duration: 750, easing: 'cubic-bezier(.16,1,.3,1)' });
        reveals.unobserve(entry.target);
      }
    }, { threshold: 0.12 });
    surface.querySelectorAll('[data-reveal]').forEach(element => reveals.observe(element));
    const steps = new IntersectionObserver(entries => {
      if (window.matchMedia('(max-width: 650px)').matches) return;
      for (const entry of entries) if (entry.isIntersecting) setActive(Number(entry.target.dataset.stage));
    }, { rootMargin: '-28% 0px -42% 0px', threshold: 0 });
    surface.querySelectorAll('[data-stage]').forEach(element => steps.observe(element));
    let journeyVisible = false;
    const journey = surface.querySelector('.di-journey');
    const updateMotion = () => {
      if (document.hidden) hide();
      journey.style.setProperty('--di-motion', journeyVisible && !document.hidden && !reduced.matches ? 'running' : 'paused');
    };
    const visibility = new IntersectionObserver(entries => { journeyVisible = entries[0].isIntersecting; updateMotion(); });
    visibility.observe(journey);
    document.addEventListener('visibilitychange', updateMotion);
    surface.addEventListener('pointermove', move, { passive: true });
    surface.addEventListener('pointerleave', hide);
    surface.addEventListener('pointerdown', press, { passive: true });
    window.addEventListener('pointerup', release, { passive: true });
    window.addEventListener('pointercancel', hide);
    window.addEventListener('keydown', keyboard);
    window.addEventListener('blur', hide);
    window.addEventListener('scroll', scroll, { passive: true });
    reduced.addEventListener('change', preference);
    fine.addEventListener('change', preference);
    updateScroll();
    return () => {
      document.documentElement.classList.remove('di-public-page');
      reveals.disconnect(); steps.disconnect(); visibility.disconnect();
      document.removeEventListener('visibilitychange', updateMotion);
      cancelAnimationFrame(pointerFrame); cancelAnimationFrame(scrollFrame);
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerleave', hide);
      surface.removeEventListener('pointerdown', press);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', hide);
      window.removeEventListener('keydown', keyboard);
      window.removeEventListener('blur', hide);
      window.removeEventListener('scroll', scroll);
      reduced.removeEventListener('change', preference);
      fine.removeEventListener('change', preference);
    };
  }, [root, cursor, progress, setActive]);
}

function SignalPreview() {
  return <div className="di-signal-preview" aria-label="Illustrative sensor reading, not live telemetry">
    <div className="di-signal-heading"><span><Icon name="activity" size={17} />Cargo condition</span><span className="di-example">Illustrative</span></div>
    <div className="di-signal-values"><div><span>Temperature</span><strong>4.8<span>°C</span></strong></div><div><span>Humidity</span><strong>64<span>%</span></strong></div></div>
    <svg className="di-signal-wave" viewBox="0 0 300 58" fill="none" aria-hidden="true"><path className="di-wave-guide" d="M0 15H300 M0 40H300" /><path className="di-wave-line" d="M0 38L14 35 26 38 39 28 51 32 64 21 77 26 90 21 103 25 116 16 129 25 142 21 155 29 168 22 181 25 194 13 207 17 220 14 233 22 246 18 259 24 272 14 285 18 300 12" /></svg>
    <div className="di-signal-foot"><Icon name="shield" size={15} /><span>Signed at the source</span><span>ESP32</span></div>
  </div>;
}

function EvidenceVisual({ active }) {
  return <div className={`di-evidence-visual di-evidence-${active}`}>
    <div className="di-visual-top"><span>THE EVIDENCE PATH</span><span>Interactive overview</span></div>
    <div className="di-evidence-core" aria-hidden="true">
      <div className="di-orbit di-orbit-one" /><div className="di-orbit di-orbit-two" />
      <svg className="di-core-connections" viewBox="0 0 460 320" fill="none"><path d="M65 160H135M325 160H395M230 52V92M230 228V268" /><path className="di-data-packet" d="M65 160H135M325 160H395" /></svg>
      <span className="di-core-node di-node-left"><Icon name="temp" size={24} /></span>
      <span className="di-core-node di-node-right"><Icon name="wallet" size={24} /></span>
      <div className="di-core"><Icon name={stages[active].icon} size={52} /><span>{['DEVICE', 'VERIFIED', 'POLICY'][active]}</span></div>
      <span className="di-node-caption di-caption-left">Sensor</span><span className="di-node-caption di-caption-right">Escrow</span>
    </div>
    <div className="di-visual-receipt" key={active}>
      <div><span>{['OBSERVATION', 'VALIDATION', 'SETTLEMENT'][active]}</span><Icon name={stages[active].icon} size={19} /></div>
      {active === 0 && <dl><div><dt>Payload</dt><dd>Temperature + humidity</dd></div><div><dt>Origin</dt><dd>Signed ESP32 packet</dd></div><div><dt>Delivery</dt><dd>AWS IoT / USB</dd></div></dl>}
      {active === 1 && <dl><div><dt>Device signature</dt><dd><Icon name="check" size={15} />Checked</dd></div><div><dt>Timestamp & nonce</dt><dd><Icon name="check" size={15} />Checked</dd></div><div><dt>Accepted evidence</dt><dd>Stored for review</dd></div></dl>}
      {active === 2 && <dl><div><dt>Trigger</dt><dd>Declared temperature rule</dd></div><div><dt>Required state</dt><dd>Funded + active</dd></div><div><dt>Verified payout</dt><dd>Local test currency</dd></div></dl>}
    </div>
    <p className="di-visual-note">Conceptual flow. Open the dashboard for current system status.</p>
  </div>;
}

const questions = [
  ['What does De-Insure monitor?', 'The prototype collects signed temperature and humidity readings from an ESP32. The workspace shows sensor history, device connectivity, policy state and transaction records. Location appears only when a real GPS fix is available.'],
  ['How are claims evaluated?', 'The default prototype policy evaluates fresh, signed evidence captured after activation against a declared temperature threshold. A funded, active local policy requires corroborating checks and three oracle votes. ML is a separate anomaly advisory, not a confirmed spoilage diagnosis.'],
  ['Is this a live insurance product?', 'De-Insure is a research prototype. A physical-device claim has been verified on a local blockchain using test currency. Public-network deployment, real-money payouts and field validation of cargo outcomes remain pending.'],
  ['How does client login work?', 'Your administrator creates a username and password and assigns a cargo device, shipment window and optional verified policy. Sign in to see your own cargo location, conditions, oracle checks and policy status. No wallet connection is required.'],
];

export default function LandingPage() {
  const [menu, setMenu] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef(null), cursor = useRef(null), progress = useRef(null), menuButton = useRef(null);
  useLandingMotion(root, cursor, progress, setActive);
  useEffect(() => {
    if (!menu) return;
    const close = event => { if (event.key === 'Escape') { setMenu(false); menuButton.current?.focus(); } };
    const desktop = window.matchMedia('(min-width: 901px)');
    const resize = () => { if (desktop.matches) setMenu(false); };
    window.addEventListener('keydown', close);
    desktop.addEventListener('change', resize);
    return () => { window.removeEventListener('keydown', close); desktop.removeEventListener('change', resize); };
  }, [menu]);
  const visitStage = index => {
    setActive(index);
    if (window.matchMedia('(max-width: 650px)').matches) return;
    document.getElementById(`di-${stages[index].id}`)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
  };
  return <div ref={root} className="di-landing" id="home">
    <a className="di-skip" href="#di-main">Skip to content</a>
    <div className="di-cursor" ref={cursor} aria-hidden="true"><span className="di-cursor-trail" /><span className="di-cursor-pointer"><svg width="24" height="30" viewBox="0 0 24 30" fill="none"><path d="M3 2.5V23l5-5 4.5 9 4-2-4.5-9H22L3 2.5Z" strokeWidth="1.8" strokeLinejoin="round" /></svg></span></div>
    <div className="di-reading-progress" ref={progress} aria-hidden="true" />
    <header className="di-header"><div className="di-nav-wrap"><Brand />
      <button className="di-menu-toggle" ref={menuButton} onClick={() => setMenu(!menu)} aria-expanded={menu} aria-controls="di-navigation" aria-label={menu ? 'Close menu' : 'Open menu'}><Icon name={menu ? 'close' : 'menu'} /></button>
      <nav id="di-navigation" className={menu ? 'di-nav di-nav-open' : 'di-nav'} aria-label="Main navigation" onClick={event => { if (event.target.closest('a')) setMenu(false); }}>
        <a href="#platform">The platform</a><a href="#how-it-works">How it works</a><a href="#evidence">Built on evidence</a>
        <div className="di-nav-actions"><a href="#/client-login" className="di-login-link">Client login</a><a href="#/admin-login" className="di-button di-button-small">Admin login</a></div>
      </nav>
    </div></header>
    <main id="di-main" tabIndex="-1">
      <section className="di-hero" aria-labelledby="di-hero-heading">
        <img className="di-hero-image" src="/landing/cargo-port.webp" srcSet="/landing/cargo-port-mobile.webp 800w, /landing/cargo-port.webp 1600w" sizes="100vw" width="1600" height="1067" fetchpriority="high" alt="Aerial view of shipping containers arranged at a cargo terminal" />
        <div className="di-hero-shade" />
        <div className="di-hero-content">
          <h1 id="di-hero-heading"><span>A safer journey.</span><span>At every <em>degree.</em></span></h1>
          <p>Your cargo has a story. Know every chapter.<br className="di-desktop-break" /> Signed sensor evidence, transparent policy rules,<br className="di-desktop-break" /> and one connected monitoring workspace.</p>
          <div className="di-hero-actions"><a className="di-button di-button-light" href="#/admin-login"><Icon name="grid" size={18} />Open monitoring dashboard</a><a className="di-text-link" href="#how-it-works">Explore how it works<span className="di-link-line" /></a></div>
        </div>
        <div className="di-hero-overlay"><span className="di-coordinate">CARGO ASSURANCE / CONNECTED BY EVIDENCE</span><SignalPreview /></div>
        <div className="di-hero-bottom"><span><Icon name="shield" size={17} />Trust starts at the source.</span><a href="#platform" aria-label="Scroll to the platform"><span>Scroll to discover</span><span className="di-scroll-capsule"><i /></span></a></div>
      </section>
      <div className="di-foundation"><p>One connected<br /><strong>chain of evidence.</strong></p><div className="di-foundation-list"><span><Icon name="activity" />ESP32 sensing</span><i /><span><Icon name="shield" />Verified telemetry</span><i /><span><Icon name="settings" />Policy rules</span><i /><span><Icon name="wallet" />Smart-contract escrow</span></div></div>

      <section className="di-platform di-section" id="platform" aria-labelledby="di-platform-heading">
        <div className="di-platform-intro" data-reveal><h2 id="di-platform-heading">Perishable cargo.<br /><span>Lasting confidence.</span></h2><p>Cold chains move more than goods. They move the things people depend on. De-Insure connects physical conditions to a record you can inspect.</p><a className="di-inline-link" href="#/dashboard">See your monitoring workspace</a><div className="di-platform-footnote"><span className="di-asterisk"><Icon name="target" size={35} /></span><p>Built for clarity.<br /><strong>From the first reading to the final receipt.</strong></p></div></div>
        <div className="di-feature-list">
          <article data-reveal><div className="di-feature-symbol"><Icon name="temp" size={27} /></div><div><h3>A pulse on every journey.</h3><p>Read temperature and humidity together. Explore signed sensor history and spot conditions that need your attention.</p><span>Condition monitoring</span></div></article>
          <article data-reveal><div className="di-feature-symbol"><Icon name="shield" size={27} /></div><div><h3>Evidence with an origin.</h3><p>Device signatures, freshness checks and replay protection keep accepted observations tied to their source.</p><span>Verifiable telemetry</span></div></article>
          <article data-reveal><div className="di-feature-symbol"><Icon name="wallet" size={27} /></div><div><h3>Know why a policy acts.</h3><p>Review coverage, rule checks and transaction receipts in one place. Every wallet payment stays yours to approve.</p><span>Transparent policy decisions</span></div></article>
        </div>
      </section>

      <section className="di-journey" id="how-it-works" aria-labelledby="di-journey-heading"><div className="di-section di-journey-inner">
        <div className="di-journey-heading" data-reveal><h2 id="di-journey-heading">From a real reading.<br />To a reason you can trust.</h2><p>Follow the signal. See what happens at each step.</p></div>
        <div className="di-story-layout"><div className="di-story-steps">{stages.map((stage, index) => <article id={`di-${stage.id}`} className={`di-story-step ${active === index ? 'di-step-active' : ''}`} data-stage={index} key={stage.id}>
          <span className="di-step-name"><Icon name={stage.icon} size={19} />{stage.name}</span><h3>{stage.title.split('\n').map(line => <span key={line}>{line}</span>)}</h3><p>{stage.text}</p><span className="di-step-detail">{stage.detail}</span>
        </article>)}</div><div className="di-story-sticky"><div className="di-stage-controls" aria-label="Explore the evidence path">{stages.map((stage, index) => <button key={stage.id} aria-pressed={active === index} onClick={() => visitStage(index)}>{['Sense', 'Verify', 'Settle'][index]}</button>)}</div><EvidenceVisual active={active} /></div></div>
      </div></section>

      <section className="di-evidence di-section" id="evidence" aria-labelledby="di-evidence-heading"><div className="di-evidence-heading" data-reveal><h2 id="di-evidence-heading">Real hardware.<br /><span>Honest progress.</span></h2><p>A working research prototype, with a clear line between what has been demonstrated and what comes next.</p></div>
        <div className="di-proof-layout"><div className="di-proof-image" data-reveal><img src="/esp32_hardware_sensors.jpg" width="1000" height="750" loading="lazy" decoding="async" alt="Illustration of an ESP32 board with attached sensors" /><span>ESP32 sensing concept · illustrative</span></div><div className="di-proof-copy" data-reveal><h3>Built beyond the screen.</h3><p>The project connects a physical ESP32, signed telemetry, backend validation and a policy workspace.</p><dl><div><dt><Icon name="check" size={17} />Physical device evidence</dt><dd>Signed temperature and humidity delivered through AWS IoT.</dd></div><div><dt><Icon name="check" size={17} />Local settlement demonstrated</dt><dd>A physical-device claim produced a verified test-currency payout on a local blockchain.</dd></div><div><dt><Icon name="activity" size={17} />The next chapter</dt><dd>Public-network settlement and real cargo outcome validation remain work ahead. ML provides an advisory.</dd></div></dl><a className="di-inline-link" href="#/system">Check current system readiness</a></div></div>
      </section>

      <section className="di-login-section" id="login" aria-labelledby="di-login-heading"><div className="di-section di-login-layout"><div className="di-login-copy" data-reveal><h2 id="di-login-heading">Your journey.<br />Your workspace.</h2><p>See the conditions. Understand your coverage.<br />Stay close to what matters.</p><a className="di-button di-button-light" href="#/dashboard"><Icon name="grid" size={18} />Open monitoring dashboard</a><span className="di-login-caption">Administrator sign-in opens the monitoring dashboard.</span></div>
        <div className="di-access-card" data-reveal><span className="di-access-icon"><Icon name="user" size={27} /></span><h3>Welcome back.</h3><p>Access your shipment workspace with the login details provided by your administrator.</p><ol><li><span>1</span>Receive your client login details</li><li><span>2</span>Sign in with your username and password</li><li><span>3</span>View your assigned shipment and policy</li></ol><a className="di-button di-access-button" href="#/client-login"><Icon name="user" size={18} />Continue to client login</a><p className="di-access-note"><Icon name="shield" size={16} /><span>Admin-issued access.<br />Only your assigned shipment is visible.</span></p></div>
      </div></section>

      <section className="di-faq di-section" aria-labelledby="di-faq-heading"><div data-reveal><h2 id="di-faq-heading">A little more<br /> <span>certainty.</span></h2><p>The details behind the journey.</p></div><div className="di-faq-list">{questions.map(([question, answer]) => <details key={question}><summary>{question}<span className="di-faq-toggle" aria-hidden="true" /></summary><p>{answer}</p></details>)}</div></section>
    </main>
    <footer className="di-footer"><div className="di-footer-main"><Brand footer /><p>Confidence at every degree.</p><a href="#home">Back to top<span className="di-top-icon"><Icon name="arrow" size={17} /></span></a></div><div className="di-footer-bottom"><span>© {new Date().getFullYear()} De-Insure. A cold-chain research prototype.</span><span>Signed evidence. Transparent decisions.</span></div></footer>
  </div>;
}
