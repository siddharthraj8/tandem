import { getMarkerSpec } from '../design/markers';

export interface MemberMarkerProps {
  markerIndex: number;
  online?: boolean;
  size?: number;
  name?: string;
  showName?: boolean;
}

function renderMarkerShape(
  shape: ReturnType<typeof getMarkerSpec>['shape'],
  fill: string,
  stroke: string,
  strokeWidth: number
) {
  switch (shape) {
    case 'circle':
      return <circle cx="10" cy="10" r="7" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />;
    case 'square':
      return (
        <rect
          x="3.5"
          y="3.5"
          width="13"
          height="13"
          rx="2"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      );
    case 'triangle':
      return (
        <polygon
          points="10,3 17.5,16.5 2.5,16.5"
          strokeLinejoin="round"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      );
    case 'diamond':
      return (
        <polygon
          points="10,2.5 17.5,10 10,17.5 2.5,10"
          strokeLinejoin="round"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      );
    case 'plus':
      return (
        <path
          d="M8,3 h4 v5 h5 v4 h-5 v5 h-4 v-5 h-5 v-4 h5 z"
          strokeLinejoin="round"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      );
    case 'hexagon':
      return (
        <polygon
          points="10,2.5 16.5,6.25 16.5,13.75 10,17.5 3.5,13.75 3.5,6.25"
          strokeLinejoin="round"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      );
  }
}

export function MemberMarker({
  markerIndex,
  online = true,
  size = 18,
  name,
  showName = false
}: MemberMarkerProps) {
  const spec = getMarkerSpec(markerIndex);
  const fill = online ? spec.color : 'var(--bg-sheet)';
  const stroke = spec.color;
  const strokeWidth = online ? 1.25 : 1.85;
  const ariaLabel = name ? `${name} (${online ? 'online' : 'offline'})` : spec.name;

  return (
    <span
      className="tandem-marker-badge"
      title={name ? `${name} (${online ? 'online' : 'offline'})` : undefined}
    >
      <svg
        className="tandem-marker-badge__svg"
        width={size}
        height={size}
        viewBox="0 0 20 20"
        role={showName ? undefined : 'img'}
        aria-hidden={showName ? true : undefined}
        aria-label={showName ? undefined : ariaLabel}
      >
        {renderMarkerShape(spec.shape, fill, stroke, strokeWidth)}
      </svg>
      {showName && name ? <span>{name}</span> : null}
    </span>
  );
}
