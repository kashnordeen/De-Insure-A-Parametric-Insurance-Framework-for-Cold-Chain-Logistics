const paths = {
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  truck: 'M2 5h12v12H2z M14 9h4l4 4v4h-8 M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M18 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  chart: 'M3 3v18h18 M6 15l4-6 5 4 6-8',
  shield: 'M12 2l8 4v6c0 5-8 10-8 10S4 17 4 12V6z M8 12l3 3 5-6',
  user: 'M16 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0 M4 21v-3a8 6 0 0 1 16 0v3',
  settings: 'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6',
  bell: 'M5 16l2-3V9a5 5 0 0 1 10 0v4l2 3z M10 20h4',
  arrow: 'M5 12h14 M13 6l6 6-6 6',
  pin: 'M19 9c0 5-7 12-7 12S5 14 5 9a7 7 0 0 1 14 0 M15 9a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
  temp: 'M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0 M12 8v9',
  drop: 'M12 2S4 11 4 15a8 8 0 0 0 16 0c0-4-8-13-8-13z',
  battery: 'M2 7h17v10H2z M22 10v4 M5 10h5v4H5z',
  activity: 'M2 12h5l3-8 4 16 3-8h5',
  menu: 'M3 6h18 M3 12h18 M3 18h18',
  close: 'M6 6l12 12 M18 6L6 18',
  check: 'M5 12l4 4L19 6',
  wallet: 'M3 6h17v15H3z M3 6V3h14v3 M15 11h6v5h-6z',
  target: 'M12 2v3 M12 19v3 M2 12h3 M19 12h3 M19 12a7 7 0 1 0-14 0 7 7 0 0 0 14 0 M14 12a2 2 0 1 0-4 0 2 2 0 0 0 4 0',
  logout: 'M10 4H4v16h6 M9 12h12 M17 8l4 4-4 4'
};
export default function Icon({
  name,
  size = 20,
  ...props
}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d={paths[name] || paths.grid} /></svg>;
}
