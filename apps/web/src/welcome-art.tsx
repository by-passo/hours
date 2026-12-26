import type { Feature } from "./feature-welcome.tsx";

// Decorative illustrations use the same paper, ink and apricot in every theme.
export function WelcomeArt({ feature }: { feature: Feature }) {
  return (
    <svg
      class="welcome-art"
      aria-hidden="true"
      viewBox="0 0 256 164"
      fill="none"
      stroke="#452103"
      stroke-width="2.5"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <ellipse cx="129" cy="149" rx="96" ry="6" fill="var(--line)" stroke="none" />
      <g stroke="var(--accent)" stroke-width="2">
        <path d="M29 65c0 7 3 10 9 10-6 0-9 3-9 10 0-7-3-10-9-10 6 0 9-3 9-10Z" />
        <path d="M219 23v13m-6.5-6.5h13M201 9l-3 7m36 28-7 1" />
        <circle cx="57" cy="18" r="3" />
      </g>
      {feature === "Projects" && (
        <g>
          <path fill="#df7839" d="M53 135 43 51q-1-11 10-12l38-4q6-1 11 4l12 10 62-6q11-1 12 10l8 74-134 16Z" />
          <g transform="rotate(8 133 71)">
            <rect x="80" y="23" width="111" height="97" rx="8" fill="#a5c2ae" />
            <rect x="91" y="15" width="109" height="97" rx="8" fill="#fff9ea" />
            <path d="M106 33h26m-26 11h73m-73 11h54" />
          </g>
          <path fill="#ffbf8a" d="M54 133 49 77q-1-10 10-10h47l12 8h78q11 0 9 11l-10 50q-2 9-11 9H67q-12 0-13-12Z" />
          <path d="M68 86h22" stroke="#fff2ce" stroke-width="6" />
          <circle cx="187" cy="116" r="35" fill="#99b8d9" />
          <circle cx="190" cy="114" r="30" fill="#fff9ea" />
          <path d="M190 93v21l15 8" stroke-width="3.5" />
          <circle cx="190" cy="114" r="3" fill="#eb8840" />
        </g>
      )}
      {feature === "Clients" && (
        <g>
          <g transform="rotate(10 139 73)">
            <rect x="76" y="21" width="128" height="98" rx="15" fill="#99b8d9" />
            <circle cx="96" cy="39" r="6" fill="#fff9ea" />
            <path d="M110 39h38" />
          </g>
          <g transform="rotate(-7 117 99)">
            <rect x="47" y="54" width="140" height="91" rx="15" fill="#df7839" />
            <rect x="47" y="49" width="140" height="91" rx="15" fill="#fff9ea" />
            <rect x="58" y="63" width="54" height="62" rx="10" fill="#ffbf8a" />
            <path d="M64 123q2-21 21-21t21 21" fill="#a5c2ae" />
            <circle cx="85" cy="88" r="13" fill="#fff9ea" />
            <path d="M123 79h44m-44 15h32m-32 15h21" />
          </g>
          <path fill="#ffbf8a" d="M159 115a27 27 0 1 1 12 23l-14 4 5-13q-3-6-3-14Z" />
          <path d="m175 115 8 8 15-17" stroke-width="4" />
        </g>
      )}
      {feature === "Invoices" && (
        <g>
          <rect x="63" y="26" width="108" height="116" rx="10" fill="#df7839" transform="rotate(-12 117 84)" />
          <g transform="rotate(6 133 79)">
            <path
              fill="#fff9ea"
              d="M78 146V23q0-10 10-10h78l22 22v111l-11-8-11 8-11-8-11 8-11-8-11 8-11-8-11 8-11-8Z"
            />
            <path fill="#ffbf8a" d="M166 13v15q0 7 7 7h15Z" />
            <path d="M94 58h77M94 71h39m25 0h13M94 83h22m42 0h13M94 95h32m32 0h13M94 109h77" />
            <g fill="#df7839" stroke="none">
              <rect x="94" y="38" width="16" height="9" rx="4.5" />
              <rect x="101" y="28" width="16" height="9" rx="4.5" />
            </g>
          </g>
          <circle cx="182" cy="118" r="32" fill="#df7839" />
          <circle cx="186" cy="115" r="31" fill="#ffbf8a" />
          <circle cx="186" cy="115" r="23" stroke-width="1.5" />
          <path d="M186 98v34m8-27h-11a5 5 0 0 0 0 10h6a5 5 0 0 1 0 10h-11" stroke-width="3" />
        </g>
      )}
      {feature === "Reports" && (
        <g>
          <g transform="rotate(-6 122 81)">
            <rect x="54" y="27" width="142" height="115" rx="14" fill="#df7839" />
            <rect x="54" y="21" width="142" height="115" rx="14" fill="#fff9ea" />
            <path d="M54 48V35q0-14 14-14h114q14 0 14 14v13Z" fill="#ffbf8a" />
            <path d="M83 15v14m84-14v14" stroke-width="5" />
            <rect x="73" y="84" width="15" height="31" rx="4" fill="#ffbf8a" />
            <rect x="98" y="66" width="15" height="49" rx="4" fill="#a5c2ae" />
            <rect x="123" y="76" width="15" height="39" rx="4" fill="#99b8d9" />
            <rect x="148" y="58" width="15" height="57" rx="4" fill="#ffbf8a" />
            <path d="M67 115h110" />
          </g>
          <path d="m187 116 28 25" stroke-width="17" />
          <path d="m187 116 28 25" stroke="#ffbf8a" stroke-width="11" />
          <circle cx="168" cy="97" r="34" fill="#99b8d9" />
          <circle cx="168" cy="97" r="26" fill="#fff9ea" />
          <path d="m150 107 11-13 8 6 13-16m-10 1 10-1 1 10" stroke-width="3" />
        </g>
      )}
    </svg>
  );
}
