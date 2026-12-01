import {
  simulateSlide,
  type CellType,
  type Direction,
  type Point,
} from '../shared/parlineEngine';

type RouteRevealProps = {
  rows: number;
  cols: number;
  start: Point;
  goal: Point;
  grid: CellType[][];
  directions: Direction[];
  waypointOverrides?: Point[];
};

export function RouteReveal({
  rows,
  cols,
  start,
  goal,
  grid: initialGrid,
  directions,
  waypointOverrides,
}: RouteRevealProps) {
  let position = start;
  let grid = initialGrid;
  const waypoints: Point[] = waypointOverrides ? [...waypointOverrides] : [];

  for (const direction of waypointOverrides ? [] : directions) {
    const result = simulateSlide(position, direction, grid, goal);
    if (result.status === 'NO_OP' || result.status === 'OUT_OF_BOUNDS') {
      break;
    }
    position = result.position;
    grid = result.nextGrid;
    waypoints.push(position);
    if (result.status === 'GOAL') {
      break;
    }
  }

  const route = [start, ...waypoints];
  const linePoints = route
    .map((point) => `${point.c + 0.5},${point.r + 0.5}`)
    .join(' ');

  return (
    <div className="route-reveal" aria-label="Completed route">
      <svg
        className="route-reveal-svg"
        viewBox={`0 0 ${cols} ${rows}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${waypoints.length} numbered waypoints`}
      >
        {route.length > 1 && (
          <polyline
            className="route-reveal-line"
            points={linePoints}
            pathLength={1}
            style={{
              animationDuration: `${Math.max(900, 450 + waypoints.length * 170)}ms`,
            }}
          />
        )}
        <g
          className="route-reveal-start"
          transform={`translate(${start.c + 0.5} ${start.r + 0.5})`}
        >
          <circle r="0.25" />
          <text textAnchor="middle" dominantBaseline="central">
            S
          </text>
        </g>
        {waypoints.length > 0 && (
          <g transform={`translate(${goal.c + 0.5} ${goal.r + 0.5})`}>
            <g
              className="route-reveal-target"
              style={{ animationDelay: `${450 + waypoints.length * 170}ms` }}
            >
              <circle r="0.43" />
              <circle r="0.12" />
            </g>
          </g>
        )}
        {waypoints.map((point, index) => (
          <g
            key={`${point.r}-${point.c}-${index}`}
            transform={`translate(${point.c + 0.5} ${point.r + 0.5})`}
          >
            <g
              className="route-reveal-waypoint"
              style={{ animationDelay: `${450 + index * 170}ms` }}
            >
              <circle r="0.31" />
              <text textAnchor="middle" dominantBaseline="central">
                {index + 1}
              </text>
            </g>
          </g>
        ))}
      </svg>
    </div>
  );
}
