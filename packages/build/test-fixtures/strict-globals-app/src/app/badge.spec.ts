import { TestBed } from '@angular/core/testing';

import { Badge } from './badge';

it("renders through Angular's DOM renderer under TestBed", () => {
  const fixture = TestBed.createComponent(Badge);
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toBe('New');
});
