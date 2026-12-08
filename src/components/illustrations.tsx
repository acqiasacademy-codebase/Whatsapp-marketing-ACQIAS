import type { SVGProps } from "react";

type IllustrationProps = SVGProps<SVGSVGElement>;

const baseProps = {
  viewBox: "0 0 180 120",
  fill: "none",
  xmlns: "http://www.w3.org/2000/svg",
  "aria-hidden": true as const,
  focusable: false as const,
};

export function ContactsIllustration(props: IllustrationProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="27" y="12" width="92" height="94" rx="10" fill="#F7FAF7" stroke="#DDE7DF" />
      <rect x="39" y="25" width="43" height="5" rx="2.5" fill="#B8C8BC" />
      <rect x="39" y="34" width="62" height="3" rx="1.5" fill="#E0E8E1" />
      <circle cx="49" cy="52" r="8" fill="#DCE9DF" />
      <path d="M44 55.5C44.9 52.7 47 51.3 49 51.3C51 51.3 53.1 52.7 54 55.5" stroke="#5F806A" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="49" cy="49" r="2.5" fill="#5F806A" />
      <rect x="63" y="47" width="38" height="4" rx="2" fill="#8EA897" />
      <rect x="63" y="54" width="27" height="3" rx="1.5" fill="#D9E3DB" />
      <circle cx="49" cy="76" r="8" fill="#F1E8D8" />
      <path d="M44 79.5C44.9 76.7 47 75.3 49 75.3C51 75.3 53.1 76.7 54 79.5" stroke="#A1875E" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="49" cy="73" r="2.5" fill="#A1875E" />
      <rect x="63" y="71" width="34" height="4" rx="2" fill="#8EA897" />
      <rect x="63" y="78" width="25" height="3" rx="1.5" fill="#D9E3DB" />
      <circle cx="126" cy="81" r="24" fill="#E8F1EA" />
      <circle cx="126" cy="81" r="18" fill="#fff" stroke="#D5E3D8" />
      <path d="M126 72V90M117 81H135" stroke="#477A58" strokeWidth="2.8" strokeLinecap="round" />
      <path d="M113 22H137" stroke="#D3E0D6" strokeWidth="4" strokeLinecap="round" />
      <path d="M113 31H129" stroke="#E3EBE5" strokeWidth="4" strokeLinecap="round" />
      <circle cx="25" cy="25" r="3" fill="#D6E7D9" />
      <circle cx="151" cy="46" r="4" fill="#F0E4CF" />
    </svg>
  );
}

export function CampaignIllustration(props: IllustrationProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="28" y="18" width="96" height="78" rx="10" fill="#F8FAF8" stroke="#DCE6DE" />
      <rect x="41" y="31" width="38" height="5" rx="2.5" fill="#A5B9AA" />
      <rect x="41" y="42" width="67" height="4" rx="2" fill="#DDE6DE" />
      <rect x="41" y="51" width="56" height="4" rx="2" fill="#DDE6DE" />
      <rect x="41" y="66" width="31" height="13" rx="6.5" fill="#E7F0E9" />
      <path d="M49 72.5L53 76L63 68" stroke="#477A58" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M91 73L144 38L129 88L116 68L91 73Z" fill="#DDEAE0" stroke="#8DAA95" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M116 68L144 38" stroke="#6A9276" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M116 68L123 84L129 88" stroke="#6A9276" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M19 54C25 54 26 49 26 45" stroke="#C2D3C6" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="3 4" />
      <circle cx="25" cy="38" r="4" fill="#F0E6D6" />
      <circle cx="151" cy="99" r="3" fill="#D5E5D8" />
      <path d="M137 15L140 21L146 24L140 27L137 33L134 27L128 24L134 21L137 15Z" fill="#E8DCC5" />
    </svg>
  );
}

export function TemplatesIllustration(props: IllustrationProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="40" y="10" width="73" height="98" rx="9" fill="#F8FAF8" stroke="#DCE6DE" />
      <path d="M91 10V31H113" fill="#EAF1EB" />
      <path d="M91 10V25C91 28.3 93.7 31 97 31H113" stroke="#DCE6DE" />
      <rect x="52" y="40" width="33" height="5" rx="2.5" fill="#A5B9AA" />
      <rect x="52" y="51" width="49" height="3.5" rx="1.75" fill="#DDE6DE" />
      <rect x="52" y="59" width="42" height="3.5" rx="1.75" fill="#DDE6DE" />
      <rect x="52" y="72" width="49" height="20" rx="5" fill="#EAF2EB" />
      <rect x="58" y="78" width="17" height="7" rx="3.5" fill="#fff" stroke="#D4E2D7" />
      <rect x="79" y="78" width="15" height="7" rx="3.5" fill="#fff" stroke="#D4E2D7" />
      <path d="M126 51C126 42.7 132.7 36 141 36C149.3 36 156 42.7 156 51C156 59.3 149.3 66 141 66H137L129 72V63.5C127.1 60.2 126 55.9 126 51Z" fill="#E8F0E9" stroke="#CFDED2" />
      <circle cx="136" cy="51" r="2" fill="#65866E" />
      <circle cx="142" cy="51" r="2" fill="#65866E" />
      <circle cx="148" cy="51" r="2" fill="#65866E" />
      <circle cx="25" cy="29" r="4" fill="#F0E6D6" />
      <circle cx="22" cy="89" r="3" fill="#D7E6DA" />
    </svg>
  );
}

export function InboxIllustration(props: IllustrationProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M28 26C28 18.8 33.8 13 41 13H99C106.2 13 112 18.8 112 26V62C112 69.2 106.2 75 99 75H58L39 89V75H41C33.8 75 28 69.2 28 62V26Z" fill="#F7FAF7" stroke="#DCE6DE" />
      <rect x="43" y="31" width="47" height="4" rx="2" fill="#A7B9AB" />
      <rect x="43" y="42" width="55" height="4" rx="2" fill="#DCE6DE" />
      <rect x="43" y="53" width="33" height="4" rx="2" fill="#DCE6DE" />
      <path d="M75 63C75 56.4 80.4 51 87 51H139C145.6 51 151 56.4 151 63V83C151 89.6 145.6 95 139 95H104L88 106V95C80.8 94.5 75 88.8 75 82V63Z" fill="#E8F1EA" stroke="#D1E1D5" />
      <rect x="91" y="67" width="42" height="4" rx="2" fill="#88A28E" />
      <rect x="91" y="77" width="31" height="4" rx="2" fill="#BDCEC1" />
      <circle cx="130" cy="25" r="5" fill="#F0E6D6" />
      <circle cx="19" cy="93" r="3" fill="#D7E6DA" />
    </svg>
  );
}

export function ReportsIllustration(props: IllustrationProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="25" y="12" width="130" height="95" rx="10" fill="#F8FAF8" stroke="#DCE6DE" />
      <path d="M44 83H137" stroke="#DCE5DE" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M44 33V83" stroke="#DCE5DE" strokeWidth="1.5" strokeLinecap="round" />
      <rect x="55" y="59" width="13" height="24" rx="3" fill="#D7E7DA" />
      <rect x="77" y="47" width="13" height="36" rx="3" fill="#AFC8B5" />
      <rect x="99" y="38" width="13" height="45" rx="3" fill="#6F9879" />
      <rect x="121" y="28" width="13" height="55" rx="3" fill="#D9E6DB" />
      <path d="M55 49L83 41L105 29L127 22" stroke="#B18F5C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="55" cy="49" r="3" fill="#B18F5C" />
      <circle cx="83" cy="41" r="3" fill="#B18F5C" />
      <circle cx="105" cy="29" r="3" fill="#B18F5C" />
      <circle cx="127" cy="22" r="3" fill="#B18F5C" />
      <circle cx="18" cy="35" r="4" fill="#DCEBDD" />
      <circle cx="162" cy="89" r="3" fill="#F0E6D6" />
    </svg>
  );
}

export function ActivityIllustration(props: IllustrationProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="36" y="18" width="108" height="78" rx="9" fill="#F8FAF8" stroke="#DCE6DE" />
      <path d="M51 77H129" stroke="#DCE5DE" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M51 40V77" stroke="#DCE5DE" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M58 68L76 57L92 62L116 39L127 44" stroke="#6F9879" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="58" cy="68" r="3" fill="#6F9879" />
      <circle cx="76" cy="57" r="3" fill="#6F9879" />
      <circle cx="92" cy="62" r="3" fill="#6F9879" />
      <circle cx="116" cy="39" r="3" fill="#6F9879" />
      <circle cx="127" cy="44" r="3" fill="#6F9879" />
      <circle cx="23" cy="87" r="4" fill="#F0E6D6" />
      <circle cx="157" cy="26" r="4" fill="#DCEBDD" />
    </svg>
  );
}

export function BroadcastIllustration(props: IllustrationProps) {
  return (
    <svg {...baseProps} viewBox="0 0 260 180" {...props}>
      <rect x="42" y="21" width="142" height="112" rx="13" fill="#F8FAF8" stroke="#DCE6DE" />
      <rect x="57" y="39" width="57" height="7" rx="3.5" fill="#91AA98" />
      <rect x="57" y="54" width="103" height="5" rx="2.5" fill="#DDE6DE" />
      <rect x="57" y="65" width="84" height="5" rx="2.5" fill="#DDE6DE" />
      <rect x="57" y="84" width="73" height="31" rx="8" fill="#E9F2EB" />
      <path d="M68 99L76 107L91 91" stroke="#527D5D" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="142" y="91" width="91" height="57" rx="10" fill="#fff" stroke="#DCE6DE" />
      <path d="M155 107H217" stroke="#A8BBAE" strokeWidth="4" strokeLinecap="round" />
      <path d="M155 118H204" stroke="#DCE6DE" strokeWidth="4" strokeLinecap="round" />
      <circle cx="160" cy="135" r="5" fill="#DDEBDD" />
      <circle cx="176" cy="135" r="5" fill="#EDE4D4" />
      <circle cx="192" cy="135" r="5" fill="#E7DCD9" />
      <path d="M191 35C191 27.8 196.8 22 204 22H228C235.2 22 241 27.8 241 35C241 42.2 235.2 48 228 48H217L207 56V48C197.8 47.5 191 43.3 191 35Z" fill="#EAF2EB" stroke="#D2E2D6" />
      <circle cx="208" cy="35" r="2" fill="#62826A" />
      <circle cx="218" cy="35" r="2" fill="#62826A" />
      <circle cx="228" cy="35" r="2" fill="#62826A" />
      <path d="M26 121L32 132L43 138L32 144L26 155L20 144L9 138L20 132L26 121Z" fill="#EDE4D4" />
      <circle cx="211" cy="166" r="5" fill="#DDEBDD" />
      <circle cx="45" cy="26" r="4" fill="#EDE4D4" />
    </svg>
  );
}
