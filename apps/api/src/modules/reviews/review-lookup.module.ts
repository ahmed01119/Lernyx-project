import { Global, Module } from '@nestjs/common';
import { ReviewLookup } from './application/review-lookup.js';
import { ReviewRepository } from './infrastructure/review.repository.js';

/**
 * Global so the public pages and "my courses" can show ratings without importing the reviews
 * module, which depends on the public pages (it drops their cached answers).
 */
@Global()
@Module({
  providers: [ReviewRepository, ReviewLookup],
  exports: [ReviewRepository, ReviewLookup],
})
export class ReviewLookupModule {}
