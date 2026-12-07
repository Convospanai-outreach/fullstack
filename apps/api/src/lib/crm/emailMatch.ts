// Prisma matches "insensitive" with ILIKE and does not escape the value, so _ and % in an address
// would match other people's addresses.
export const sameEmail = (email: string) => ({ equals: email.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const });
