import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import type { Observable } from 'rxjs';
import { tap } from 'rxjs';
import { LivePublisher } from './live-publisher.js';

// Every request gets a live queue; its updates go out after the handler succeeded, so after its commits.
@Injectable()
export class LiveInterceptor implements NestInterceptor {
  constructor(private readonly publisher: LivePublisher) {}

  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const queue = this.publisher.open();
    return next.handle().pipe(
      tap({
        complete: () => this.publisher.close(queue, true),
        error: () => this.publisher.close(queue, false),
      }),
    );
  }
}
