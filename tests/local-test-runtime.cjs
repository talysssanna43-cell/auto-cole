// Explicit opt-out for isolated test processes; deployed functions default to
// durable storage even when the hosting platform sets no runtime markers.
process.env.NODE_ENV = 'test';
