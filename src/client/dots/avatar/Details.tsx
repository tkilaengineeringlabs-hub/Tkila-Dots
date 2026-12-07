function Freckles() {
  return (
    <g fill="var(--dot-face-color)" opacity=".5">
      {[60, 68, 76, 124, 132, 140].map((x, i) => (
        <circle key={x} cx={x} cy={113 + (i % 2) * 5} r="2" />
      ))}
    </g>
  );
}
function Cheeks() {
  return (
    <g fill="#FCA6B9" opacity=".75">
      <ellipse cx="64" cy="115" rx="10" ry="5" />
      <ellipse cx="136" cy="115" rx="10" ry="5" />
    </g>
  );
}
export const details = { freckles: Freckles, cheeks: Cheeks };
