// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useId, type ReactNode } from 'react';
import { CopyCodeButton } from './CopyCodeButton';
import type { EditorView, PaneRole } from './editorView';
import { SearchToggle } from './find/SearchToggle';
import { ChipIcon, FlaskIcon, SimOnlyIcon } from './icons';
import { RoleIcon, usePopover } from './RoleIcon';
import { DESIGN_CHECK_TEXT } from './simOnly/designCheckText';
import { SimToggle } from './SimToggle';
import { TEXT, detectedAs, regionCount } from './testbenchText';
import type { AnalyzedUnit, FileRole, UnitRole } from './tbDetect/types';

export interface PairOption {
  readonly fileId: string;
  readonly name: string;
  readonly role: FileRole | undefined;
}

export interface PaneRun {
  readonly running: boolean;
  readonly disabled: boolean;
  /** Play greyed out while another simulation runs, and why (paneRun.ts). */
  readonly blockedReason?: string;
  readonly onClick: () => void;
}

export interface RegionNav {
  /** 0-based. */
  readonly index: number;
  readonly count: number;
  readonly label: string;
  readonly onStep: (step: 1 | -1) => void;
}

/**
 * What the role badge's View group shows and does (docs/impl_search.md § 4.1, D19):
 * it replaced the [TB | Both | RTL] switch.
 */
export interface PaneViewControl {
  /** The pair's pin, if the student chose a view for it; undefined when the setting decides. */
  readonly pinned: EditorView | undefined;
  /** False when the column is too narrow for two panes. */
  readonly canSplit: boolean;
  readonly onPin: (view: EditorView) => void;
  /** Drops the pair's pin: the split setting decides again. */
  readonly onUseSetting: () => void;
}

/** What a design pane's badge shows of the design check (docs/impl_sim_only_warnings.md § 5.3). */
export interface DesignCheckBadge {
  /** Set while the file is SIM-only: the badge's tooltip and the menu's *Detected* line. */
  readonly simOnly?: { readonly tooltip: string; readonly detected: string };
  /** The file is marked *Simulation model* (S9). */
  readonly simModel: boolean;
  readonly onSimModel: (simModel: boolean) => void;
}

/** What every pane header with a file has (docs/cleanup_file_tabs.md § 5.2, § 5.3). */
interface FilePaneHeaderProps {
  fileName: string;
  /** The file's name as the button that opens the file menu (FileMenu.tsx). */
  nameButton: ReactNode;
  /** The file's text, for the Copy button beside its name. */
  code: string;
  run: PaneRun | null;
  /** At the right end, in the rightmost pane only: the suggestion chip. */
  end?: ReactNode;
  /** The role badge's View group. */
  viewControl: PaneViewControl;
  /** A design pane's design check; absent for a testbench pane, or with the check off. */
  designCheck?: DesignCheckBadge;
}

export interface RolePaneHeaderProps extends FilePaneHeaderProps {
  pane: PaneRole;
  /** The unit this pane shows and runs, from the current analysis. */
  unit: AnalyzedUnit | undefined;
  /** The file's role override, if the student set one. */
  roleOverride: UnitRole | undefined;
  regions: RegionNav | null;
  onSetRole: (role: UnitRole | undefined) => void;
  pairOptions: readonly PairOption[];
  onPairWith: (fileId: string) => void;
  /** Design pane only: Create testbench, for another testbench of this design. */
  onCreateTestbench?: () => void;
}

/**
 * A testbench or design pane's header (docs/impl_split_screen.md § 4.4): run control,
 * role badge (a menu), file name and region navigator (TB pane). Tinted in the role
 * colour with a top accent (D25); icon and text, never colour alone. The badge sits
 * between Play and the name.
 */
export function RolePaneHeader(props: RolePaneHeaderProps) {
  const { pane, fileName, nameButton, code, run, regions, end } = props;
  return (
    <div className={`wb-panehead is-${pane}`}>
      {run && <PaneRunButton fileName={fileName} run={run} />}
      <RoleBadge {...props} />
      {nameButton}
      <CopyCodeButton fileName={fileName} code={code} />
      <span className="wb-panehead__divider" aria-hidden="true" />
      <SearchToggle fileName={fileName} />
      <span className="wb-panehead__spacer" />
      {regions && regions.count > 1 && <RegionNavigator regions={regions} />}
      {end}
    </div>
  );
}

export interface PlainPaneHeaderProps extends FilePaneHeaderProps {
  /** The file's role override, if the student set one: the menu then offers *Use detection*. */
  roleOverride: UnitRole | undefined;
  /** *Treat as testbench* / *Use detection* in the badge menu. */
  onSetRole: (role: UnitRole | undefined) => void;
}

/**
 * The header of one design file with no testbench (docs/cleanup_file_tabs.md § 5.2):
 * no tint; an untinted RTL badge whose menu can show a testbench beside it
 * (docs/impl_search.md D18, D19); a divider sets Play apart from the name.
 */
export function PlainPaneHeader({ fileName, nameButton, code, run, end, viewControl, roleOverride, onSetRole, designCheck }: PlainPaneHeaderProps) {
  return (
    <div className="wb-panehead is-plain">
      {run && (
        <>
          <PaneRunButton fileName={fileName} run={run} />
          <span className="wb-panehead__divider" aria-hidden="true" />
        </>
      )}
      <PlainRoleBadge viewControl={viewControl} roleOverride={roleOverride} onSetRole={onSetRole} designCheck={designCheck} />
      {nameButton}
      <CopyCodeButton fileName={fileName} code={code} />
      <span className="wb-panehead__divider" aria-hidden="true" />
      <SearchToggle fileName={fileName} />
      <span className="wb-panehead__spacer" />
      {end}
    </div>
  );
}

/**
 * A pane with no file to show (impl_split_screen.md § 4.6): its role badge, whose menu
 * closes the pane (the other file is then shown alone), and the chip when rightmost.
 */
export function EmptyPaneHeader({ pane, onClose, end }: { pane: PaneRole; onClose: () => void; end?: ReactNode }) {
  return (
    <div className={`wb-panehead is-${pane}`}>
      <BadgeMenu pane={pane}>
        {(choose) => <MenuItem onClick={() => choose(onClose)} label={pane === 'tb' ? TEXT.closeTestbenchPane : TEXT.closeDesignPane} />}
      </BadgeMenu>
      <span className="wb-panehead__spacer" />
      {end}
    </div>
  );
}

function PaneRunButton({ fileName, run }: { fileName: string; run: PaneRun }) {
  return (
    <SimToggle
      fileName={fileName}
      running={run.running}
      disabled={run.disabled}
      blockedReason={run.blockedReason}
      onClick={run.onClick}
    />
  );
}

function RegionNavigator({ regions }: { regions: RegionNav }) {
  return (
    <span className="wb-panehead__regions">
      <button type="button" className="wb-panehead__btn" aria-label={TEXT.previousRegion} title={TEXT.previousRegion} onClick={() => regions.onStep(-1)}>
        ‹
      </button>
      <span className="wb-panehead__region" aria-live="polite">
        {regionCount(regions.index + 1, regions.count)} <span className="wb-panehead__region-label">{regions.label}</span>
      </span>
      <button type="button" className="wb-panehead__btn" aria-label={TEXT.nextRegion} title={TEXT.nextRegion} onClick={() => regions.onStep(1)}>
        ›
      </button>
    </span>
  );
}

/**
 * A role badge: a labelled TB / RTL button that opens a menu (docs/impl_search.md
 * D18). `children` gets `choose`, which runs an action and closes the menu.
 */
function BadgeMenu({
  pane,
  plain = false,
  simOnly,
  children,
}: {
  pane: PaneRole;
  /** The untinted RTL badge of a design with no testbench. */
  plain?: boolean;
  /** A design that only works in simulation: the SIM-only badge, with this tooltip. */
  simOnly?: string;
  children: (choose: (action: () => void) => void) => ReactNode;
}) {
  const menu = usePopover<HTMLSpanElement>();
  const menuId = useId();
  const look = badgeLook(pane, simOnly);
  const choose = (action: () => void) => {
    action();
    menu.setOpen(false);
  };
  return (
    <span className="wb-panehead__badge-wrap" ref={menu.rootRef}>
      <button
        type="button"
        className={`wb-rolebadge is-${look.kind}${plain ? ' is-plain' : ''}`}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? menuId : undefined}
        title={look.title}
        onClick={() => menu.setOpen(!menu.open)}
      >
        <look.Icon aria-hidden="true" />
        <span className="wb-rolebadge__label">{look.label}</span>
      </button>
      {menu.open && (
        <div className="wb-menu" role="menu" id={menuId}>
          {children(choose)}
        </div>
      )}
    </span>
  );
}

/** The badge's label, icon, tooltip and colour: TB, RTL, or SIM-only for a design that only works in simulation. */
function badgeLook(pane: PaneRole, simOnlyTooltip: string | undefined) {
  if (pane === 'tb') return { kind: 'tb', Icon: FlaskIcon, label: TEXT.tbLabel, title: TEXT.tbTooltip };
  if (simOnlyTooltip !== undefined) return { kind: 'simonly', Icon: SimOnlyIcon, label: DESIGN_CHECK_TEXT.simOnlyLabel, title: simOnlyTooltip };
  return { kind: 'rtl', Icon: ChipIcon, label: TEXT.rtlLabel, title: TEXT.rtlTooltip };
}

/** What the menu says detection found: the student's own mark, the SIM-only findings, or the role. */
function detectedText({ roleOverride, unit, designCheck }: Pick<RolePaneHeaderProps, 'roleOverride' | 'unit' | 'designCheck'>): string {
  if (roleOverride) return TEXT.roleFromOverride;
  if (designCheck?.simOnly) return designCheck.simOnly.detected;
  return unit ? detectedAs(unit.role, unit.confidence) : TEXT.noEvidence;
}

/** The role badge of a split pane: the view (D19), detection, role override, pairing. */
function RoleBadge(props: RolePaneHeaderProps) {
  const { pane, unit, roleOverride, onSetRole, pairOptions, onPairWith, viewControl, designCheck, onCreateTestbench } = props;
  const pairList = usePopover<HTMLDivElement>();
  return (
    <BadgeMenu pane={pane} simOnly={designCheck?.simOnly?.tooltip}>
      {(choose) => (
        <>
          <ViewGroup pane={pane} control={viewControl} onChoose={choose} />
          <p className="wb-menu__info" role="presentation">
            {detectedText({ roleOverride, unit, designCheck })}
          </p>
          <MenuItem checked={roleOverride === 'tb'} onClick={() => choose(() => onSetRole('tb'))} label={TEXT.treatAsTestbench} />
          <MenuItem checked={roleOverride === 'rtl'} onClick={() => choose(() => onSetRole('rtl'))} label={TEXT.treatAsDesign} />
          <MenuItem checked={roleOverride === undefined} onClick={() => choose(() => onSetRole(undefined))} label={TEXT.useDetection} />
          {designCheck && <SimModelItem designCheck={designCheck} onChoose={choose} />}
          {onCreateTestbench && <MenuItem onClick={() => choose(onCreateTestbench)} label={TEXT.createAnotherTestbench} />}
          <div ref={pairList.rootRef}>
            <button type="button" role="menuitem" className="wb-menu__item" aria-expanded={pairList.open} onClick={() => pairList.setOpen(!pairList.open)}>
              {TEXT.pairWith}
            </button>
            {pairList.open && <PairList options={pairOptions} onPick={(id) => choose(() => onPairWith(id))} />}
          </div>
        </>
      )}
    </BadgeMenu>
  );
}

/** *Show design beside* / *Show testbench beside*: pins both panes, disabled while the column is too narrow (D19). */
function ShowBesideItem({ pane, control, onChoose, checked }: { pane: PaneRole; control: PaneViewControl; onChoose: (action: () => void) => void; checked?: boolean }) {
  return (
    <MenuItem
      checked={checked}
      disabled={!control.canSplit}
      title={control.canSplit ? undefined : TEXT.tooNarrow}
      onClick={() => onChoose(() => control.onPin('both'))}
      label={pane === 'tb' ? TEXT.showDesignBeside : TEXT.showTestbenchBeside}
    />
  );
}

/**
 * The role badge menu's View group (docs/impl_search.md D19): only this file, the
 * other side beside it, or the split setting. Checked by the pair's pin.
 */
function ViewGroup({ pane, control, onChoose }: { pane: PaneRole; control: PaneViewControl; onChoose: (action: () => void) => void }) {
  const { pinned, onPin, onUseSetting } = control;
  return (
    <div role="group" aria-label={TEXT.viewGroup} className="wb-menu__group">
      <MenuItem checked={pinned === pane} onClick={() => onChoose(() => onPin(pane))} label={TEXT.showOnlyThisFile} />
      <ShowBesideItem pane={pane} control={control} onChoose={onChoose} checked={pinned === 'both'} />
      <MenuItem checked={pinned === undefined} onClick={() => onChoose(() => onUseSetting())} label={TEXT.useSplitSetting} />
    </div>
  );
}

/**
 * A design with no testbench: the untinted RTL badge (D18). Its menu opens the
 * testbench pane, marks the file a testbench, or drops a role override (D19).
 */
function PlainRoleBadge({
  viewControl,
  roleOverride,
  onSetRole,
  designCheck,
}: {
  viewControl: PaneViewControl;
  roleOverride: UnitRole | undefined;
  onSetRole: (role: UnitRole | undefined) => void;
  designCheck?: DesignCheckBadge;
}) {
  return (
    <BadgeMenu pane="rtl" plain simOnly={designCheck?.simOnly?.tooltip}>
      {(choose) => (
        <>
          {designCheck?.simOnly && <p className="wb-menu__info" role="presentation">{designCheck.simOnly.detected}</p>}
          <ShowBesideItem pane="rtl" control={viewControl} onChoose={choose} />
          <MenuItem onClick={() => choose(() => onSetRole('tb'))} label={TEXT.treatAsTestbench} />
          {roleOverride && <MenuItem onClick={() => choose(() => onSetRole(undefined))} label={TEXT.useDetection} />}
          {designCheck && <SimModelItem designCheck={designCheck} onChoose={choose} />}
        </>
      )}
    </BadgeMenu>
  );
}

/** *Simulation model*: a check item; keeps the SIM-only label and hides the line warnings (S9). */
function SimModelItem({ designCheck, onChoose }: { designCheck: DesignCheckBadge; onChoose: (action: () => void) => void }) {
  const { simModel, onSimModel } = designCheck;
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={simModel}
      className="wb-menu__item"
      title={DESIGN_CHECK_TEXT.simModelHint}
      onClick={() => onChoose(() => onSimModel(!simModel))}
    >
      <span className="wb-menu__check" aria-hidden="true">
        {simModel ? '✓' : ''}
      </span>
      {DESIGN_CHECK_TEXT.simModel}
    </button>
  );
}

/** A menu item; a radio item (with its tick) when `checked` is given. */
function MenuItem({
  label,
  checked,
  onClick,
  disabled,
  title,
}: {
  label: string;
  checked?: boolean;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
}) {
  const radio = checked !== undefined;
  return (
    <button
      type="button"
      role={radio ? 'menuitemradio' : 'menuitem'}
      aria-checked={radio ? checked : undefined}
      className="wb-menu__item"
      disabled={disabled}
      title={title}
      onClick={onClick}
    >
      <span className="wb-menu__check" aria-hidden="true">
        {checked ? '✓' : ''}
      </span>
      {label}
    </button>
  );
}

/** Same-language files to pair with, each with its role icon (D25). */
export function PairList({ options, onPick }: { options: readonly PairOption[]; onPick: (fileId: string) => void }) {
  if (options.length === 0) return <p className="wb-menu__info">{TEXT.noPairCandidates}</p>;
  return (
    <div className="wb-menu__list">
      {options.map((o) => (
        <button key={o.fileId} type="button" role="menuitem" className="wb-menu__item" onClick={() => onPick(o.fileId)}>
          <RoleIcon role={o.role} />
          {o.name}
        </button>
      ))}
    </div>
  );
}
