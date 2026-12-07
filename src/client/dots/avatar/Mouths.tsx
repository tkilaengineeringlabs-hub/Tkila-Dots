function Smile() {
  return (
    <path
      d="M87 119Q100 133 113 119"
      fill="none"
      stroke="var(--dot-face-color)"
      strokeWidth="4"
      strokeLinecap="round"
    />
  );
}
function Happy() {
  return (
    <g>
      <path
        d="M85 117Q100 121 115 117Q113 139 100 139Q87 139 85 117Z"
        fill="#25213a"
      />
      <path d="M90 131Q100 124 110 131Q100 141 90 131" fill="#F49AAE" />
    </g>
  );
}
function Neutral() {
  return (
    <path
      d="M90 124H110"
      stroke="var(--dot-face-color)"
      strokeWidth="3.5"
      strokeLinecap="round"
    />
  );
}
function Laugh() {
  return (
    <g>
      <path
        d="M83 116Q100 120 117 116Q116 143 100 143Q84 143 83 116Z"
        fill="#25213a"
      />
      <path d="M88 118Q100 120 112 118L110 124H90Z" fill="#fff" />
      <ellipse cx="100" cy="136" rx="9" ry="5" fill="#F49AAE" />
    </g>
  );
}
function Surprised() {
  return (
    <ellipse
      cx="100"
      cy="126"
      rx="7"
      ry="10"
      fill="#25213a"
      stroke="var(--dot-face-color)"
      strokeWidth="1.5"
    />
  );
}
function Angry() {
  return (
    <path
      d="M87 129Q100 114 113 129"
      stroke="var(--dot-face-color)"
      strokeWidth="4"
      fill="none"
      strokeLinecap="round"
    />
  );
}
function Cute() {
  return (
    <path
      d="M85 119Q85 131 93 130Q100 130 100 122Q100 130 108 130Q116 131 116 119"
      stroke="var(--dot-face-color)"
      strokeWidth="3.5"
      fill="none"
      strokeLinecap="round"
    />
  );
}
function Shy() {
  return (
    <g>
      <path
        d="M93 125Q100 131 107 125"
        stroke="var(--dot-face-color)"
        strokeWidth="3"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M65 117L63 122M71 118L69 123M130 118L128 123M136 117L134 122"
        stroke="#E88FA7"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </g>
  );
}
export const mouths = {
  smile: Smile,
  happy: Happy,
  neutral: Neutral,
  laugh: Laugh,
  surprised: Surprised,
  angry: Angry,
  cute: Cute,
  shy: Shy,
};
