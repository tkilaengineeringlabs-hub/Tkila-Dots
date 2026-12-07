const centers = [76, 124];
function SparkEye({ x, wide = false }: { x: number; wide?: boolean }) {
  return (
    <g>
      <ellipse
        cx={x}
        cy="94"
        rx={wide ? 12 : 10}
        ry={wide ? 14 : 13}
        fill="var(--dot-eye-paint)"
        stroke="#fff"
        strokeOpacity=".16"
        strokeWidth="1.5"
      />
      <ellipse cx={x - 3} cy="89" rx="3.3" ry="4" fill="#fff" />
      <circle cx={x + 4} cy="100" r="1.7" fill="#fff" opacity=".5" />
    </g>
  );
}
function Normal() {
  return (
    <>
      {centers.map((x) => (
        <SparkEye key={x} x={x} />
      ))}
    </>
  );
}
function Happy() {
  return (
    <g
      stroke="var(--dot-face-color)"
      strokeWidth="4.5"
      fill="none"
      strokeLinecap="round"
    >
      <path d="M65 96Q76 79 87 96M113 96Q124 79 135 96" />
    </g>
  );
}
function Sleepy() {
  return (
    <g
      stroke="var(--dot-face-color)"
      strokeWidth="4"
      fill="none"
      strokeLinecap="round"
    >
      <path d="M65 94Q76 104 87 94M113 94Q124 104 135 94" />
      <path d="M65 94L62 92M135 94L138 92" strokeWidth="2" />
    </g>
  );
}
function Focused() {
  return (
    <g>
      <Normal />
      <path
        d="M64 77L86 84M114 84L136 77"
        stroke="var(--dot-face-color)"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </g>
  );
}
function Surprised() {
  return (
    <g>
      {centers.map((x) => (
        <g key={x}>
          <ellipse cx={x} cy="94" rx="13" ry="16" fill="#fff" />
          <ellipse cx={x} cy="95" rx="7" ry="10" fill="var(--dot-eye-paint)" />
          <circle cx={x - 2} cy="91" r="2.5" fill="#fff" />
        </g>
      ))}
    </g>
  );
}
function Pixel() {
  return (
    <g fill="#71EDFA" stroke="#173E58" strokeWidth="1">
      {centers.map((x) => (
        <path
          key={x}
          d={`M${x - 6} 83h12v5h5v12h-5v5h-12v-5h-5V88h5ZM${x - 2} 88v12h4V88Z`}
          fillRule="evenodd"
        />
      ))}
    </g>
  );
}
function Robotic() {
  return (
    <g>
      {centers.map((x) => (
        <g key={x}>
          <rect
            x={x - 12}
            y="81"
            width="24"
            height="26"
            rx="8"
            fill="#1C4056"
          />
          <rect x={x - 7} y="86" width="14" height="16" rx="4" fill="#71EDFA" />
          <path
            d={`M${x - 5} 89h10M${x - 5} 94h10M${x - 5} 99h10`}
            stroke="#fff"
            opacity=".45"
            strokeWidth="1"
          />
        </g>
      ))}
    </g>
  );
}
function Cute() {
  return (
    <g>
      {centers.map((x) => (
        <SparkEye key={x} x={x} wide />
      ))}
      <path
        d="M65 82L62 78M134 82L138 78"
        stroke="var(--dot-face-color)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <ellipse cx="60" cy="111" rx="7" ry="3" fill="#F09EB8" opacity=".8" />
      <ellipse cx="140" cy="111" rx="7" ry="3" fill="#F09EB8" opacity=".8" />
    </g>
  );
}
export const eyes = {
  normal: Normal,
  happy: Happy,
  sleepy: Sleepy,
  focused: Focused,
  surprised: Surprised,
  pixel: Pixel,
  robotic: Robotic,
  cute: Cute,
};
