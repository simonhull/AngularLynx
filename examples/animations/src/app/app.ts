import {
  type AnimationCallbackEvent,
  Component,
  signal,
  viewChild,
  type ElementRef,
} from '@angular/core';
import {
  type BaseLynxElement,
  LYNX_ELEMENTS,
  type LynxAnimation,
} from '@blotch/angular-lynx';

@Component({
  selector: 'app-root',
  template: `
    <scroll-view class="h-full bg-zinc-50" scroll-orientation="vertical">
      <view
        class="px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))]"
      >
        <text class="mb-1 text-[28px] font-bold text-zinc-900">Animations</text>
        <text class="mb-5 text-[13px] text-zinc-500">
          CSS transitions, keyframes, the JS animate() API, and Angular's
          animate.enter and animate.leave.
        </text>

        <view class="mb-4 rounded-xl border border-zinc-200 bg-white p-4">
          <text
            class="uppercase mb-3 text-[11px] font-bold tracking-[0.5px] text-zinc-400"
          >
            CSS Transition
          </text>
          <view
            class="demo-box transition-box"
            [class.transition-active]="transitionOn()"
            (bindtap)="toggleTransition()"
          >
            <text class="text-sm font-medium text-white">Tap to toggle</text>
          </view>
        </view>

        <view class="mb-4 rounded-xl border border-zinc-200 bg-white p-4">
          <text
            class="uppercase mb-3 text-[11px] font-bold tracking-[0.5px] text-zinc-400"
          >
            CSS Keyframes
          </text>
          <view
            class="demo-box keyframe-box"
            [class.spinning]="spinOn()"
            (bindtap)="toggleSpin()"
          >
            <text class="text-sm font-medium text-white">Tap to spin</text>
          </view>
        </view>

        <view class="mb-4 rounded-xl border border-zinc-200 bg-white p-4">
          <text
            class="uppercase mb-3 text-[11px] font-bold tracking-[0.5px] text-zinc-400"
          >
            JS animate() API
          </text>
          <view
            #animBox
            class="demo-box animate-box"
            (bindtap)="runAnimation()"
          >
            <text class="text-sm font-medium text-white">Tap to pulse</text>
          </view>
        </view>

        <view class="mb-4 rounded-xl border border-zinc-200 bg-white p-4">
          <text
            class="uppercase mb-3 text-[11px] font-bold tracking-[0.5px] text-zinc-400"
          >
            animate.enter / animate.leave
          </text>
          <view class="demo-button" (bindtap)="toggleCard()">
            <text class="text-sm font-medium text-white">
              {{ cardShown() ? 'Hide card' : 'Show card' }}
            </text>
          </view>
          <view class="stage">
            @if (cardShown()) {
              <view
                class="card"
                animate.enter="card-enter"
                animate.leave="card-leave"
              >
                <text class="text-sm font-medium text-white">
                  Enter and leave classes
                </text>
              </view>
            }
          </view>
        </view>

        <view class="mb-4 rounded-xl border border-zinc-200 bg-white p-4">
          <text
            class="uppercase mb-3 text-[11px] font-bold tracking-[0.5px] text-zinc-400"
          >
            (animate.enter) / (animate.leave)
          </text>
          <view class="demo-button" (bindtap)="addItem()">
            <text class="text-sm font-medium text-white">Add an item</text>
          </view>
          @for (item of items(); track item) {
            <view
              class="item"
              (animate.enter)="slideIn($event)"
              (animate.leave)="slideOut($event)"
              (bindtap)="removeItem(item)"
            >
              <text class="text-sm text-zinc-900">
                Item {{ item }}: tap to remove
              </text>
            </view>
          }
        </view>
      </view>
    </scroll-view>
  `,
  styles: [
    `
      .demo-box {
        align-items: center;
        justify-content: center;
        border-radius: 10px;
      }

      .transition-box {
        width: 140px;
        height: 60px;
        background-color: #6366f1;
        transition: background-color 0.5s ease-in-out;
      }
      .transition-active {
        background-color: #22c55e;
      }

      @keyframes rotate {
        from {
          transform: rotate(0deg);
        }
        to {
          transform: rotate(360deg);
        }
      }
      .keyframe-box {
        width: 80px;
        height: 80px;
        background-color: #f97316;
      }
      .spinning {
        animation: rotate 1s linear infinite;
      }

      .animate-box {
        width: 140px;
        height: 60px;
        background-color: #3b82f6;
      }

      .demo-button {
        align-self: flex-start;
        padding: 10px 16px;
        border-radius: 10px;
        background-color: #18181b;
      }
      .stage {
        height: 96px;
        margin-top: 12px;
      }
      .card {
        height: 80px;
        align-items: center;
        justify-content: center;
        border-radius: 12px;
        background-color: #8b5cf6;
      }
      /* animate.enter adds this class, and takes it off when the animation
         ends; animate.leave adds the other, and removes the element when
         its animation ends. The build reads both durations from these rules
         (see guide/animations). */
      @keyframes card-enter {
        from {
          opacity: 0;
          transform: translateY(24px) scale(0.96);
        }
        to {
          opacity: 1;
          transform: translateY(0px) scale(1);
        }
      }
      @keyframes card-leave {
        from {
          opacity: 1;
          transform: scale(1);
        }
        to {
          opacity: 0;
          transform: scale(0.9);
        }
      }
      .card-enter {
        animation: card-enter 300ms ease-out;
      }
      .card-leave {
        animation: card-leave 250ms ease-in forwards;
      }

      .item {
        margin-top: 8px;
        padding: 12px;
        border-radius: 10px;
        background-color: #f4f4f5;
      }
    `,
  ],
  imports: [LYNX_ELEMENTS],
})
export class App {
  readonly transitionOn = signal(false);
  readonly spinOn = signal(false);
  readonly animBoxRef = viewChild<ElementRef>('animBox');
  readonly cardShown = signal(false);
  readonly items = signal([1, 2]);
  #nextItem = 3;

  #anim: LynxAnimation | null = null;

  toggleTransition(): void {
    this.transitionOn.update((v) => !v);
  }

  toggleSpin(): void {
    this.spinOn.update((v) => !v);
  }

  toggleCard(): void {
    this.cardShown.update((v) => !v);
  }

  addItem(): void {
    this.items.update((items) => [...items, this.#nextItem++]);
  }

  removeItem(item: number): void {
    this.items.update((items) => items.filter((other) => other !== item));
  }

  /**
   * An enter animation of its own: Angular calls this as the item is
   * inserted, and needs nothing back.
   */
  slideIn(event: AnimationCallbackEvent): void {
    const element = event.target as unknown as BaseLynxElement;
    element.animate(
      [
        { opacity: 0, transform: 'translateX(-40px)' },
        { opacity: 1, transform: 'translateX(0px)' },
      ],
      { duration: 250, easing: 'ease-out' },
    );
    event.animationComplete();
  }

  /**
   * Angular keeps the item until animationComplete() is called, then
   * removes it.
   */
  slideOut(event: AnimationCallbackEvent): void {
    const element = event.target as unknown as BaseLynxElement;
    element.animate(
      [
        { opacity: 1, transform: 'translateX(0px)' },
        { opacity: 0, transform: 'translateX(80px)' },
      ],
      { duration: 250, easing: 'ease-in', fill: 'forwards' },
    );
    setTimeout(() => event.animationComplete(), 250);
  }

  runAnimation(): void {
    const el = this.animBoxRef();
    if (!el) return;
    this.#anim?.cancel();
    this.#anim = el.nativeElement.animate(
      [
        { transform: 'scale(1)', opacity: 1 },
        { transform: 'scale(1.3)', opacity: 0.7 },
        { transform: 'scale(1)', opacity: 1 },
      ],
      { duration: 600, easing: 'ease-in-out' },
    );
  }
}
