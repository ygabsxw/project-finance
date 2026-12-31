"use client";

import { Dialog as Primitive } from "radix-ui";
import type { ReactNode } from "react";

export function DetailDrawer({
  children,
  onClose,
  title,
  restoreFocus,
}: {
  children: ReactNode;
  onClose: () => void;
  title: string;
  restoreFocus: () => void;
}) {
  return (
    <Primitive.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Primitive.Portal>
        <Primitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
        <Primitive.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col overflow-y-auto rounded-t-2xl border-t border-border bg-card p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl lg:inset-y-0 lg:left-auto lg:w-full lg:max-w-lg lg:rounded-none lg:border-l lg:border-t-0 lg:p-6"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            restoreFocus();
          }}
        >
          <Primitive.Title className="sr-only">{title}</Primitive.Title>
          {children}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
