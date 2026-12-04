import { Box, Text } from 'ink';
import type { ReactElement } from 'react';
import type { Line, Row } from './lines.js';
import type { Palette } from './palette.js';
import type { Role } from './palette.js';
import type { TuiSymbols } from './symbols.js';

/** A line of styled segments as Ink text. */
export function Styled({ line, pal, inverse = false }: { line: Line; pal: Palette; inverse?: boolean }): ReactElement {
  return (
    <>
      {line.map((g, i) => (
        <Text key={i} color={pal.color(g.c)} bold={g.b} inverse={g.i || inverse}>
          {g.t}
        </Text>
      ))}
    </>
  );
}

/** One row of a panel: the left side is cut to fit, the right side always stays. */
export function RowView({ row, width, pal }: { row: Row; width: number; pal: Palette }): ReactElement {
  const bg = row.selected && pal.enabled ? pal.color('selection') : undefined;
  const inverse = Boolean(row.selected) && !pal.enabled;
  return (
    <Box width={width} height={1} flexShrink={0} backgroundColor={bg}>
      <Box flexGrow={1} flexShrink={1} overflow="hidden">
        <Text wrap="truncate-end">
          <Styled line={row.left} pal={pal} inverse={inverse} />
        </Text>
      </Box>
      {row.right ? (
        <Box flexShrink={0}>
          <Text wrap="truncate">
            <Styled line={row.right} pal={pal} inverse={inverse} />
          </Text>
        </Box>
      ) : null}
    </Box>
  );
}

interface PanelProps {
  title: string;
  /** Short text on the right of the top border, such as a count or "more ↓". */
  right?: string;
  width: number;
  height: number;
  rows: Row[];
  pal: Palette;
  sym: TuiSymbols;
  /** Border and title color. */
  border: Role;
  titleRole: Role;
}

const len = (t: string): number => [...t].length;

/**
 * A bordered panel with its title set into the top edge. Ink draws borders without titles,
 * so the top edge is drawn here and the other three sides by Ink.
 */
export function Panel({ title, right, width, height, rows, pal, sym, border, titleRole }: PanelProps): ReactElement {
  const rightText = right ? ` ${right} ` : '';
  const maxTitle = Math.max(1, width - 4 - len(rightText) - 2);
  const shown = len(title) > maxTitle ? [...title].slice(0, maxTitle - 1).join('') + sym.ellipsis : title;
  const titleText = ` ${shown} `;
  const fill = Math.max(0, width - 4 - len(titleText) - len(rightText));
  const edge = pal.color(border);
  const inner = Math.max(1, width - 2);
  const bodyH = Math.max(0, height - 1);
  return (
    <Box flexDirection="column" width={width} height={height} flexShrink={0}>
      <Text wrap="truncate">
        <Text color={edge}>{`${sym.corner.tl}${sym.h}`}</Text>
        <Text color={pal.color(titleRole)} bold>
          {titleText}
        </Text>
        <Text color={edge}>{sym.h.repeat(fill)}</Text>
        {rightText ? <Text color={pal.color('dim')}>{rightText}</Text> : null}
        <Text color={edge}>{`${sym.h}${sym.corner.tr}`}</Text>
      </Text>
      <Box
        flexDirection="column"
        width={width}
        height={bodyH}
        borderStyle={sym.border}
        borderTop={false}
        borderColor={edge}
        overflow="hidden"
      >
        {rows.slice(0, Math.max(0, bodyH - 1)).map((row, i) => (
          <RowView key={i} row={row} width={inner} pal={pal} />
        ))}
      </Box>
    </Box>
  );
}
