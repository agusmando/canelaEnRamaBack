import { beforeEach, describe, expect, it, vi } from "vitest";

// SuperTokens no se toca: getUser devuelve la cuenta que el test define.
const getUser = vi.fn();
vi.mock("supertokens-node", () => ({
  default: { getUser: (...a: any[]) => getUser(...a) },
  EmailPassword: {},
  EmailVerification: {},
  Session: {},
  UserRoles: {},
}));

const { UserService } = await import("../src/services/user.service.js");
const { guestUserId } = await import("../src/services/order.service.js");

const actor = { userId: "user-1", roles: [], permissions: [], isStaff: false } as any;

const authUser = (email: string, verified = true) => ({
  emails: [email],
  loginMethods: [{ verified, hasSameEmailAs: (e?: string) => e === email }],
});

describe("vinculación de compras de invitado", () => {
  let updateMany: ReturnType<typeof vi.fn>;
  let service: InstanceType<typeof UserService>;

  beforeEach(() => {
    getUser.mockReset();
    updateMany = vi.fn(async () => ({ count: 2 }));
    service = new UserService({ order: { updateMany } } as any);
  });

  it("pasa las órdenes guest del email verificado a la cuenta", async () => {
    getUser.mockResolvedValue(authUser("ana@example.com"));

    const res = await service.claimGuestOrders(actor);

    expect(res).toEqual({ claimed: 2 });
    expect(updateMany).toHaveBeenCalledWith({
      where: { userSuperTokensId: { in: [guestUserId("ana@example.com")] } },
      data: { userSuperTokensId: "user-1" },
    });
  });

  it("un email sin verificar no reclama nada", async () => {
    getUser.mockResolvedValue(authUser("ana@example.com", false));

    expect(await service.claimGuestOrders(actor)).toEqual({ claimed: 0 });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("sin usuario en SuperTokens no reclama nada", async () => {
    getUser.mockResolvedValue(undefined);

    expect(await service.claimGuestOrders(actor)).toEqual({ claimed: 0 });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
