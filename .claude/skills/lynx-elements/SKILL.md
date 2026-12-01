---
name: lynx-elements
description: Reference for using Lynx elements in Angular component templates. Use when writing or reviewing templates that use Lynx elements, their attributes and events, LYNX_ELEMENTS, or the build's unknown-element warnings (NG8001, NG8002).
metadata:
  internal: true
---

# Lynx Elements Reference

Reference for using Lynx elements in Angular components. Use this when writing or reviewing component templates.

## Setup

Import `LYNX_ELEMENTS` into every component whose template uses Lynx elements. Generated components (`ng generate component`) already do:

```typescript
import { Component } from '@angular/core';
import { LYNX_ELEMENTS } from '@blotch/angular-lynx';

@Component({
  selector: 'app-example',
  imports: [LYNX_ELEMENTS],
  template: `<view><text>Hello</text></view>`,
})
export class Example {}
```

`LYNX_ELEMENTS` declares each element as a directive, with the attributes Lynx reads as typed inputs, so `[src]="url()"` type-checks. Bind an attribute it doesn't declare with `[attr.name]`. Don't add `CUSTOM_ELEMENTS_SCHEMA`: it accepts any dashed tag, including a component left out of `imports`.

## What checks a template

- **`ng test` and the editor** check templates strictly: without `LYNX_ELEMENTS`, `<view>` is an unknown element (NG8001) and `[src]` an unknown property (NG8002).
- **`ng build` and `ng serve`** accept Lynx's elements, and the attributes `LYNX_ELEMENTS` declares for them, in a component that doesn't import it (they read the declarations from the runtime's `.d.ts`; `element-checks.ts` and `lynx-element-attributes.ts` in the rsbuild plugin). Every other NG8001 and NG8002, such as a component left out of `imports`, a mistyped input, or `<image [srcc]>`, is reported at the `elementChecks` build option's level: `"warning"` (the default, the build passes), `"error"` (fails, as `ng test` does) or `"off"` (left out, as before).
- **HTML tags** the runtime renders as Lynx elements (`div` as a `<view>`, `span` and `p` as a `<text>`, `img` as an `<image>`) take their element's attributes in `ng build`, and a component's host and `canvas` take the attributes every element takes (LynxElementBase's). `ng test` doesn't know them there: use `[attr.x]` or the Lynx element in tested code.
- **An app's own native elements** need a directive that selects the tag and declares its attributes, or `CUSTOM_ELEMENTS_SCHEMA` on the components that use them.

## Elements

### Basic

- **`<view>`** — Container (like `div`). The basic building block for layouts.
- **`<text>`** — Text. All visible text must be inside a `<text>`; a nested `<text>` runs inline.
- **`<image>`** — Image. `[src]="imageUrl()"`.

### Layout

- **`<scroll-view>`** — Scrollable container. `scroll-orientation="vertical"` or `"horizontal"`.
- **`<list>`** with **`<list-item [item-key]="id">`** — Native list that creates rows as they scroll into view.

### Structural

- **`<block>`**, **`<if>`**, **`<for>`** — Lynx's own; prefer Angular's `@if` and `@for`.

`skills/angular-lynx/references/lynx-elements.md` has every element with its attributes and events.

## Event Handling

Bind Lynx events by name with the `bind` prefix (or `catch` to stop them bubbling). Angular's `(click)` works too:

```html
<view (bindtap)="onTap($event)">
  <text>Tap me</text>
</view>
```

## Styling

Class-based (preferred) or inline styles:

```html
<view class="container">
  <text class="title">Title</text>
</view>

<view style="display: flex; flex-direction: column;">
  <text style="font-size: 18px; color: blue;">Styled</text>
</view>
```

## Best Practices

1. Use Angular's `@if`/`@for` instead of `<if>`/`<for>`.
2. Prefer class-based styling over inline styles.
3. Group related elements in `<view>` containers.
4. Minimize nesting depth for performance.
5. Use `<list>` with `@for` (or `*lynxListFor`) for long lists.

## Complete Example

```typescript
import { Component } from '@angular/core';
import { LYNX_ELEMENTS } from '@blotch/angular-lynx';

@Component({
  selector: 'app-user-profile',
  imports: [LYNX_ELEMENTS],
  template: `
    <view class="profile-container">
      <view class="header">
        <image [src]="user.avatarUrl" class="avatar" />
        <text class="username">{{ user.name }}</text>
      </view>
      <list class="posts-list" scroll-orientation="vertical">
        @for (post of user.posts; track post.id) {
          <list-item [item-key]="post.id">
            <view class="post-item">
              <text class="post-title">{{ post.title }}</text>
              <text class="post-content">{{ post.content }}</text>
              <view class="like-button" (bindtap)="likePost(post.id)">
                <text>Like</text>
              </view>
            </view>
          </list-item>
        }
      </list>
    </view>
  `,
})
export class UserProfile {
  readonly user = {
    name: 'Jane Doe',
    avatarUrl: 'assets/avatar.png',
    posts: [{ id: 1, title: 'First Post', content: 'This is my first post' }],
  };

  likePost(postId: number): void {
    console.log(`Liked post ${postId}`);
  }
}
```
