// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useId, useRef, type ReactNode } from 'react';
import { cx } from '../../board';
import { handleMenuKey, useFocusShownItem, useKeepInsideEditor } from '../FileMenu';
import { ChevronDownIcon } from '../icons';
import { usePopover } from '../RoleIcon';

export interface HexMenuItem {
  readonly label: string;
  /** Where the result can be used, or what it is: a line of its own under the label. */
  readonly detail: string;
  readonly onChoose: () => void;
}

export interface HexMenuProps {
  readonly label: string;
  readonly icon: ReactNode;
  readonly items: readonly HexMenuItem[];
  /** The menu a student is meant to find: drawn as the main button. */
  readonly primary?: boolean;
  readonly disabled?: boolean;
}

/** A button in the HEX editor's header with a drop-down menu: Export and Generate HDL. */
export function HexMenu({ label, icon, items, primary = false, disabled = false }: HexMenuProps) {
  const popover = usePopover<HTMLSpanElement>();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const close = () => {
    popover.setOpen(false);
    buttonRef.current?.focus();
  };
  return (
    <span className={cx('wb-hexmenu', primary && 'is-primary')} ref={popover.rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={cx('wb-hexhead__button', primary && 'is-primary')}
        aria-haspopup="menu"
        aria-expanded={popover.open}
        aria-controls={popover.open ? menuId : undefined}
        disabled={disabled}
        title={label}
        onClick={() => popover.setOpen(!popover.open)}
      >
        {icon}
        <span className="wb-hexhead__label">{label}</span>
        <ChevronDownIcon className="wb-hexhead__chevron" aria-hidden="true" />
      </button>
      {popover.open && <MenuItems id={menuId} items={items} onClose={close} />}
    </span>
  );
}

function MenuItems({ id, items, onClose }: { id: string; items: readonly HexMenuItem[]; onClose: () => void }) {
  const menuRef = useRef<HTMLDivElement>(null);
  useFocusShownItem(menuRef);
  useKeepInsideEditor(menuRef);
  const choose = (item: HexMenuItem) => {
    onClose();
    item.onChoose();
  };
  return (
    <div className="wb-menu wb-hexmenu__list" role="menu" id={id} ref={menuRef} onKeyDown={(event) => handleMenuKey(event, onClose)}>
      {items.map((item) => (
        <button key={item.label} type="button" role="menuitem" className="wb-menu__item wb-hexmenu__item" onClick={() => choose(item)}>
          <span>{item.label}</span>
          <span className="wb-hexmenu__detail">{item.detail}</span>
        </button>
      ))}
    </div>
  );
}
