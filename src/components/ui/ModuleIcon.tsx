import type { ReactNode } from "react";

type ModuleIconProps = {
  moduleKey: string;
  size?: number;
  className?: string;
};

export default function ModuleIcon({
  moduleKey,
  size = 28,
  className = "",
}: ModuleIconProps) {

  let artwork: ReactNode;

  switch (moduleKey) {

    // PROJECTS - CLIPBOARD CHECKLIST
        case "projects":
      artwork = (
        <>
          {/* Clipboard backing */}
          <rect
            x="4" y="3.5"
            width="16" height="19"
            rx="1.5"
            fill="currentColor"
            fillOpacity=".28"
            strokeWidth="1.1"
          />

          {/* Paper */}
          <rect
            x="6" y="5.5"
            width="12" height="15"
            rx=".5"
            fill="#102B46"
            strokeWidth=".7"
          />

          {/* Raised metal clip */}
          <path
            d="M9 3V2.5Q9 1 10.5 1h3Q15 1 15 2.5V3h1v4H8V3Z"
            fill="currentColor"
            fillOpacity=".85"
            strokeWidth=".8"
          />

          <path
            d="M10 3h4"
            stroke="#102B46"
            strokeWidth=".8"
          />

          {/* Completed task checkboxes */}
          <rect
            x="7.5" y="9"
            width="3.2" height="3.2"
            rx=".35"
            strokeWidth=".7"
          />

          <path
            d="m8.1 10.5 1 1 2-2.8"
            strokeWidth="1.1"
          />

          <rect
            x="7.5" y="14"
            width="3.2" height="3.2"
            rx=".35"
            strokeWidth=".7"
          />

          <path
            d="m8.1 15.5 1 1 2-2.8"
            strokeWidth="1.1"
          />

          {/* Project schedule lines */}
          <path
            d="M12.5 9.5H16.5
               M12.5 11.5H15
               M12.5 14.5H16.5
               M12.5 16.5H15
               M7.5 19H16.5"
            strokeWidth=".8"
          />
        </>
      );
      break;



    // KNOWLEDGE - LIGHT BULB
        case "knowledge":
      artwork = (
        <>
          {/* Glass envelope */}
          <path
            d="M8.5 17
               C8.5 14.5 4.8 13.2 4.8 8.6
               A7.2 7.2 0 0 1 19.2 8.6
               C19.2 13.2 15.5 14.5 15.5 17Z"
            fill="currentColor"
            fillOpacity=".17"
            strokeWidth="1.1"
          />

          {/* Glass reflection */}
          <path
            d="M7 8.3Q7.2 5.5 9.6 4.5"
            strokeWidth="1"
            opacity=".8"
          />

          <path
            d="M7.2 10.4V11.2"
            strokeWidth=".7"
            opacity=".6"
          />

          {/* Filament assembly */}
          <path
            d="M10 17V12
               L8.8 8.5
               L10.5 10
               L12 8
               L13.5 10
               L15.2 8.5
               L14 12V17"
            strokeWidth=".9"
          />

          {/* Insulating collar */}
          <path
            d="M8.5 17H15.5V18.4H8.5Z"
            fill="currentColor"
            fillOpacity=".7"
            strokeWidth=".7"
          />

          {/* Threaded metal base */}
          <path
            d="M9 18.4H15V21L13.5 22.5H10.5L9 21Z"
            fill="currentColor"
            fillOpacity=".45"
            strokeWidth=".8"
          />

          <path
            d="M9 19.5l6-1
               M9 21l6-1
               M10.5 22l3-.5"
            strokeWidth=".65"
          />

          {/* Light rays */}
          <path
            d="M12 .5V1.5
               M2 3L3.5 4.5
               M22 3L20.5 4.5
               M.5 9H2.5
               M21.5 9H23.5
               M2 15L3.5 14
               M22 15L20.5 14"
            strokeWidth=".9"
          />
        </>
      );
      break;



    // ESTIMATES - DOLLAR SIGN
        case "estimate":
      artwork = (
        <>
          {/* Coin body */}
          <circle
            cx="12" cy="12" r="10.6"
            fill="currentColor"
            fillOpacity=".22"
            strokeWidth="1.15"
          />

          {/* Raised rim */}
          <circle
            cx="12" cy="12" r="8.3"
            strokeWidth=".85"
          />

          {/* Recessed coin face */}
          <circle
            cx="12" cy="12" r="7.5"
            fill="#102B46"
            strokeWidth=".4"
          />

          {/* Reeded coin detailing */}
          {Array.from({ length: 24 }, (_, index) => (
            <path
              key={index}
              d="M12 1.8V3.1"
              transform={`rotate(${index * 15} 12 12)`}
              strokeWidth=".65"
            />
          ))}

          {/* Engraved dollar symbol */}
          <path
            d="M15.6 7.7H10
               C6.8 7.7 6.8 11.8 10 11.8
               H14
               C17.2 11.8 17.2 16.2 14 16.2
               H8.4"
            strokeWidth="1.8"
          />

          <path
            d="M12 5.5V18.5"
            strokeWidth="1.3"
          />
        </>
      );
      break;



    // INVENTORY - STACKED WOOD BOARDS
                case "supply-chain":
                case "inventory":
      artwork = (
        <>
          {/* Bottom board */}
          <rect
            x="1.5" y="17.5"
            width="20" height="4.5"
            rx=".25"
            fill="currentColor"
            fillOpacity=".12"
            strokeWidth="1.15"
          />

          {/* Third layer */}
          <rect
            x="4" y="13"
            width="18.5" height="4.5"
            rx=".25"
            fill="currentColor"
            fillOpacity=".18"
            strokeWidth="1.15"
          />

          {/* Second layer - left board */}
          <rect
            x="1" y="8.5"
            width="10" height="4.5"
            rx=".25"
            fill="currentColor"
            fillOpacity=".12"
            strokeWidth="1.15"
          />

          {/* Second layer - right board */}
          <rect
            x="12" y="8.5"
            width="8.5" height="4.5"
            rx=".25"
            fill="currentColor"
            fillOpacity=".12"
            strokeWidth="1.15"
          />

          {/* Top board */}
          <rect
            x="5" y="4"
            width="17" height="4.5"
            rx=".25"
            fill="currentColor"
            fillOpacity=".2"
            strokeWidth="1.15"
          />

          {/* Top board end grain */}
          <path
            d="M7 7 C10 4.5 16 4.5 20 7"
            strokeWidth=".7"
          />

          <path
            d="M10 7.5 Q14 5.5 17 7.5"
            strokeWidth=".65"
          />

          {/* Left board end grain */}
          <path
            d="M2.5 11.8 Q6 8 9.5 11.8"
            strokeWidth=".7"
          />

          {/* Right board end grain */}
          <path
            d="M13.5 10 Q16 13.5 19 10"
            strokeWidth=".7"
          />

          {/* Third layer end grain */}
          <path
            d="M6 14.2 C10 17.5 17 17.5 21 14.2"
            strokeWidth=".7"
          />

          <path
            d="M10 14.2 Q14 17 18 14.2"
            strokeWidth=".65"
          />

          {/* Bottom board end grain */}
          <path
            d="M3 20.8 C8 17.5 15 17.5 20 20.8"
            strokeWidth=".7"
          />

          <path
            d="M7 21 Q11 18.5 16 21"
            strokeWidth=".65"
          />
        </>
      );
      break;





    // MAKER - CIRCULAR SAW BLADE
            case "maker": {
      const toothCount = 12;
      const step = 360 / toothCount;

      function point(radius: number, degrees: number) {
        const angle = degrees * Math.PI / 180;

        return `${(12 + Math.cos(angle) * radius).toFixed(3)}
                ${(12 + Math.sin(angle) * radius).toFixed(3)}`;
      }

      const bladePath = Array.from(
        { length: toothCount },
        (_, index) => {
          const a = index * step;

          return [
            index === 0
              ? `M ${point(9.3, a)}`
              : `L ${point(9.3, a)}`,

            // Curved heel of the tooth.
            `Q ${point(10.3, a + 3)}
               ${point(11.2, a + 12)}`,

            // Forward-projecting cutting tip.
            `L ${point(11.4, a + 18)}`,

            // Hook-angle cutting face.
            `L ${point(8.1, a + 11)}`,

            // Rounded chip-clearance gullet.
            `Q ${point(7.3, a + 23)}
               ${point(9.3, a + 30)}`,
          ].join(" ");
        }
      ).join(" ") + " Z";

      artwork = (
        <>
          {/* Solid blade plate with open arbor hole */}
          <path
            d={`${bladePath}
                M14.2 12
                A2.2 2.2 0 1 0 9.8 12
                A2.2 2.2 0 1 0 14.2 12Z`}
            fill="currentColor"
            fillOpacity=".65"
            fillRule="evenodd"
            strokeWidth=".65"
          />

          {/* Individual carbide cutting tips */}
          {Array.from({ length: toothCount }, (_, index) => {
            const a = index * step;

            return (
              <path
                key={index}
                d={`M ${point(11.2, a + 12)}
                    L ${point(11.4, a + 18)}
                    L ${point(9.9, a + 15)}
                    Z`}
                fill="currentColor"
                strokeWidth=".5"
              />
            );
          })}

          {/* Curved expansion slots */}
          {[0, 120, 240].map((angle) => (
            <g
              key={angle}
              transform={`rotate(${angle} 12 12)`}
              stroke="#102B46"
            >
              <path
                d="M12 3.7v2.5l1.1.9"
                strokeWidth="1"
              />
              <circle
                cx="13.1"
                cy="7.1"
                r=".55"
                fill="#102B46"
                stroke="none"
              />
            </g>
          ))}
        </>
      );

      break;
    }




    // MARKET - STOREFRONT
        case "market":
      artwork = (
        <>
          {/* Building structure */}
          <path
            d="M3 9H21V22H3Z"
            fill="currentColor"
            fillOpacity=".2"
            strokeWidth="1"
          />

          {/* Fascia */}
          <rect
            x="4" y="1.5"
            width="16" height="3"
            rx=".4"
            fill="currentColor"
            fillOpacity=".6"
            strokeWidth=".8"
          />

          <path
            d="M8 3H16"
            stroke="#102B46"
            strokeWidth=".85"
          />

          {/* Sloping awning */}
          <path
            d="M4 4.5H20L23 10H1Z"
            fill="currentColor"
            fillOpacity=".22"
            strokeWidth=".9"
          />

          {/* Alternating awning stripes */}
          <path
            d="M6.5 4.5H9.5L8.5 10H4Z
               M12 4.5H15L16 10H12Z
               M17.5 4.5H20L23 10H19Z"
            fill="currentColor"
            fillOpacity=".8"
            strokeWidth=".5"
          />

          {/* Scalloped lower awning */}
          <path
            d="M1 10
               Q3 13 5 10
               Q7 13 9 10
               Q11 13 13 10
               Q15 13 17 10
               Q20 13 23 10"
            fill="currentColor"
            fillOpacity=".25"
            strokeWidth=".9"
          />

          {/* Display window */}
          <rect
            x="5" y="13.5"
            width="9" height="5.5"
            fill="#102B46"
            strokeWidth=".8"
          />

          <path
            d="M9.5 13.5V19
               M5 16.2H14"
            strokeWidth=".65"
          />

          {/* Window reflection */}
          <path
            d="m6 15 1.5-1
               m10 18 2-2"
            strokeWidth=".65"
            opacity=".7"
          />

          {/* Store entrance */}
          <rect
            x="16" y="13"
            width="3.5" height="9"
            fill="#102B46"
            strokeWidth=".8"
          />

          <path
            d="M17 14.5H18.5V17.5H17Z"
            strokeWidth=".55"
          />

          <circle
            cx="18.5" cy="19.3" r=".45"
            fill="currentColor"
            stroke="none"
          />

          {/* Foundation */}
          <path
            d="M1.5 22H22.5"
            strokeWidth="1.3"
          />
        </>
      );
      break;



    // SUPPLIERS - HANDSHAKE
            case "suppliers":
      artwork = (
        <>
          {/* Cargo compartment */}
          <rect
            x="1" y="3"
            width="13" height="13.5"
            rx=".6"
            fill="currentColor"
            fillOpacity=".25"
            strokeWidth="1"
          />

          {/* Reinforced cargo panel */}
          <rect
            x="2.5" y="4.5"
            width="10" height="10"
            rx=".3"
            strokeWidth=".6"
          />

          {/* Cargo compartment detailing */}
          <path
            d="M4 6.5h7
               M4 8.5h7
               M4 10.5h7"
            strokeWidth=".65"
            opacity=".65"
          />

          {/* Truck cab */}
          <path
            d="M14 7H18.5L22.5 11.5V17H14Z"
            fill="currentColor"
            fillOpacity=".5"
            strokeWidth="1"
          />

          {/* Cab windshield */}
          <path
            d="M16 8.5H18L20.5 11.5H16Z"
            fill="#102B46"
            strokeWidth=".75"
          />

          {/* Windshield reflection */}
          <path
            d="m17 9.2 1.3 1.6"
            strokeWidth=".55"
            opacity=".7"
          />

          {/* Cab door */}
          <path
            d="M15.3 12.7H20.5V16H15.3Z"
            strokeWidth=".55"
          />

          {/* Door handle */}
          <path
            d="M16.3 13.5H17.6"
            strokeWidth=".85"
          />

          {/* Headlight */}
          <rect
            x="21.2" y="12.8"
            width="1.3" height="1.5"
            rx=".25"
            fill="currentColor"
            strokeWidth=".5"
          />

          {/* Chassis and bumpers */}
          <path
            d="M1 16.5H23V18.3H1Z"
            fill="currentColor"
            fillOpacity=".6"
            strokeWidth=".8"
          />

          {/* Rear tail light */}
          <rect
            x="1" y="14.5"
            width="1" height="1.5"
            fill="currentColor"
            strokeWidth=".5"
          />

          {/* Rear tire */}
          <circle
            cx="5.5" cy="18.5" r="3"
            fill="#102B46"
            strokeWidth="1.15"
          />

          {/* Rear wheel rim */}
          <circle
            cx="5.5" cy="18.5" r="1.6"
            fill="currentColor"
            fillOpacity=".4"
            strokeWidth=".65"
          />

          {/* Front tire */}
          <circle
            cx="18.5" cy="18.5" r="3"
            fill="#102B46"
            strokeWidth="1.15"
          />

          {/* Front wheel rim */}
          <circle
            cx="18.5" cy="18.5" r="1.6"
            fill="currentColor"
            fillOpacity=".4"
            strokeWidth=".65"
          />

          {/* Wheel hubs */}
          <circle
            cx="5.5" cy="18.5" r=".5"
            fill="currentColor"
            stroke="none"
          />

          <circle
            cx="18.5" cy="18.5" r=".5"
            fill="currentColor"
            stroke="none"
          />

          {/* Lower chassis detail */}
          <path
            d="M9 19H15"
            strokeWidth=".85"
          />
        </>
      );
      break;




    // CORE / DEFAULT

    // FINANCE - FINANCIAL GROWTH CHART
    case "finance":
      artwork = (
        <>
          <path
            d="M2 2V22H23"
            strokeWidth="1.2"
          />

          <path
            d="M5 15H9V20H5Z"
            fill="currentColor"
            fillOpacity=".35"
            strokeWidth=".8"
          />

          <path
            d="M11 11H15V20H11Z"
            fill="currentColor"
            fillOpacity=".55"
            strokeWidth=".8"
          />

          <path
            d="M17 6H21V20H17Z"
            fill="currentColor"
            fillOpacity=".8"
            strokeWidth=".8"
          />

          <path
            d="M4 12L9 9L13 10L21 2"
            strokeWidth="1.5"
          />

          <path
            d="M16.5 2H21V6.5"
            strokeWidth="1.5"
          />

          <path
            d="M3 7H4.5
               M3 12H4.5
               M3 17H4.5"
            strokeWidth=".65"
          />

          <path
            d="M6 17H8
               M12 13H14
               M18 8H20"
            strokeWidth=".65"
            opacity=".7"
          />
        </>
      );
      break;

    // PEOPLE - WORKFORCE GROUP
    case "people":
      artwork = (
        <>
          {/* Left team member */}
          <circle
            cx="5.3" cy="7"
            r="2.8"
            fill="currentColor"
            fillOpacity=".3"
            strokeWidth=".9"
          />

          <path
            d="M.8 19V15.5
               Q.8 11 5.3 11
               Q9.8 11 9.8 15.5
               V19Z"
            fill="currentColor"
            fillOpacity=".25"
            strokeWidth=".9"
          />

          {/* Right team member */}
          <circle
            cx="18.7" cy="7"
            r="2.8"
            fill="currentColor"
            fillOpacity=".3"
            strokeWidth=".9"
          />

          <path
            d="M14.2 19V15.5
               Q14.2 11 18.7 11
               Q23.2 11 23.2 15.5
               V19Z"
            fill="currentColor"
            fillOpacity=".25"
            strokeWidth=".9"
          />

          {/* Central team member */}
          <circle
            cx="12" cy="5.5"
            r="3.6"
            fill="#102B46"
            strokeWidth="1.15"
          />

          <circle
            cx="12" cy="5.5"
            r="3"
            fill="currentColor"
            fillOpacity=".4"
            stroke="none"
          />

          <path
            d="M5.5 22V16.5
               Q5.5 10.5 12 10.5
               Q18.5 10.5 18.5 16.5
               V22Z"
            fill="#102B46"
            strokeWidth="1.15"
          />

          <path
            d="M6.5 21V16.5
               Q6.5 11.5 12 11.5
               Q17.5 11.5 17.5 16.5
               V21Z"
            fill="currentColor"
            fillOpacity=".4"
            stroke="none"
          />

          {/* Shirt collar and tie */}
          <path
            d="M9 11.5L12 15L15 11.5"
            strokeWidth=".8"
          />

          <path
            d="M12 15L10.8 18.8
               L12 20L13.2 18.8Z"
            fill="currentColor"
            strokeWidth=".5"
          />

          <path
            d="M8.5 17V22
               M15.5 17V22"
            strokeWidth=".7"
          />
        </>
      );
      break;

    case "intelligence":
      artwork = (
        <>
          <path d="M12 3.8V20.2M3.8 12H20.2M12 3.8L3.8 12L12 20.2L20.2 12Z" strokeWidth="1" />
          <circle cx="12" cy="3.8" r="2.1" fill="#111317" strokeWidth="1.2" />
          <circle cx="3.8" cy="12" r="2.1" fill="#111317" strokeWidth="1.2" />
          <circle cx="20.2" cy="12" r="2.1" fill="#111317" strokeWidth="1.2" />
          <circle cx="12" cy="20.2" r="2.1" fill="#111317" strokeWidth="1.2" />
          <circle cx="12" cy="12" r="2.5" fill="currentColor" fillOpacity=".65" strokeWidth="1.1" />
        </>
      );
      break;

    default:
      artwork = (
        <>
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="12" cy="12" r="1" />
        </>
      );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {artwork}
    </svg>
  );
}