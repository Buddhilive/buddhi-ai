import { booleanAttribute, Component, computed, Directive, input } from '@angular/core';
import {
  ChevronLeft,
  ChevronRight,
  LucideAngularModule,
  MoreHorizontal,
} from 'lucide-angular';
import { cn } from '../../../lib/utils/cn';
import { buttonVariants, type ButtonSize } from '../button/button';

/**
 * Semantic `<nav role="navigation" aria-label="pagination">` container.
 */
@Component({
  selector: 'lk-pagination',
  template: `
    <nav
      [attr.aria-label]="ariaLabel()"
      data-slot="pagination"
      [class]="navClasses()"
    >
      <ng-content />
    </nav>
  `,
  host: {
    class: 'block',
  },
})
export class LkPagination {
  readonly ariaLabel = input<string>('pagination');
  readonly class = input<string>('');
  protected readonly navClasses = computed(() =>
    cn('mx-auto flex w-full justify-center', this.class()),
  );
}

/**
 * Unordered list (`<ul>`) containing pagination items.
 */
@Directive({
  selector: 'ul[lkPaginationContent], lk-pagination-content',
  host: {
    'data-slot': 'pagination-content',
    '[class]': 'hostClasses()',
  },
})
export class LkPaginationContent {
  readonly class = input<string>('');
  protected readonly hostClasses = computed(() =>
    cn('flex flex-row items-center gap-1', this.class()),
  );
}

/**
 * Individual pagination item (`<li>`).
 */
@Directive({
  selector: 'li[lkPaginationItem], lk-pagination-item',
  host: {
    'data-slot': 'pagination-item',
  },
})
export class LkPaginationItem {}

/**
 * Page link or button styled with `buttonVariants` and `aria-current="page"` when active.
 */
@Directive({
  selector: 'a[lkPaginationLink], button[lkPaginationLink]',
  host: {
    'data-slot': 'pagination-link',
    '[attr.aria-current]': 'isActive() ? "page" : null',
    '[attr.data-active]': 'isActive() ? "true" : null',
    '[class]': 'hostClasses()',
  },
})
export class LkPaginationLink {
  readonly isActive = input(false, { transform: booleanAttribute });
  readonly size = input<ButtonSize>('icon');
  readonly class = input<string>('');

  protected readonly hostClasses = computed(() =>
    cn(
      buttonVariants({
        variant: this.isActive() ? 'outline' : 'ghost',
        size: this.size(),
      }),
      this.class(),
    ),
  );
}

/**
 * Previous-page control with `ChevronLeft` icon and accessible label.
 */
@Component({
  selector: 'a[lkPaginationPrevious], button[lkPaginationPrevious]',
  imports: [LucideAngularModule],
  template: `
    <lucide-icon [img]="ChevronLeft" aria-hidden="true" class="size-4" />
    <span class="hidden sm:block"><ng-content>Previous</ng-content></span>
  `,
  host: {
    'aria-label': 'Go to previous page',
    'data-slot': 'pagination-previous',
    '[class]': 'hostClasses()',
  },
})
export class LkPaginationPrevious {
  protected readonly ChevronLeft = ChevronLeft;
  readonly class = input<string>('');

  protected readonly hostClasses = computed(() =>
    cn(
      buttonVariants({ variant: 'ghost', size: 'default' }),
      'gap-1 px-2.5 sm:pl-2.5',
      this.class(),
    ),
  );
}

/**
 * Next-page control with `ChevronRight` icon and accessible label.
 */
@Component({
  selector: 'a[lkPaginationNext], button[lkPaginationNext]',
  imports: [LucideAngularModule],
  template: `
    <span class="hidden sm:block"><ng-content>Next</ng-content></span>
    <lucide-icon [img]="ChevronRight" aria-hidden="true" class="size-4" />
  `,
  host: {
    'aria-label': 'Go to next page',
    'data-slot': 'pagination-next',
    '[class]': 'hostClasses()',
  },
})
export class LkPaginationNext {
  protected readonly ChevronRight = ChevronRight;
  readonly class = input<string>('');

  protected readonly hostClasses = computed(() =>
    cn(
      buttonVariants({ variant: 'ghost', size: 'default' }),
      'gap-1 px-2.5 sm:pr-2.5',
      this.class(),
    ),
  );
}

/**
 * Ellipsis indicator for skipped page ranges.
 */
@Component({
  selector: 'span[lkPaginationEllipsis], lk-pagination-ellipsis',
  imports: [LucideAngularModule],
  template: `
    <lucide-icon [img]="MoreHorizontal" aria-hidden="true" class="size-4" />
    <span class="sr-only">More pages</span>
  `,
  host: {
    'aria-hidden': 'true',
    'data-slot': 'pagination-ellipsis',
    '[class]': 'hostClasses()',
  },
})
export class LkPaginationEllipsis {
  protected readonly MoreHorizontal = MoreHorizontal;
  readonly class = input<string>('');

  protected readonly hostClasses = computed(() =>
    cn('flex size-9 items-center justify-center', this.class()),
  );
}
