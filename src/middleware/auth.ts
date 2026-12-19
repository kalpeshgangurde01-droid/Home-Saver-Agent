import type { Request, Response, NextFunction } from 'express';

export interface RequestUser {
  uid: string;
  email?: string;
  name?: string;
}

export interface AuthRequest extends Request {
  user?: RequestUser;
}

const DEFAULT_HOUSEHOLD_USER: RequestUser = {
  uid: 'default-household',
  email: 'household@homesaver.local',
  name: 'My Household',
};

export const requireAuth = (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): void => {
  req.user = DEFAULT_HOUSEHOLD_USER;
  next();
};
