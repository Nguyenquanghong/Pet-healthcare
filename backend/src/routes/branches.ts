import { Router } from 'express';
import type { BranchValue } from '../application/ports/branches.js';
import type { BranchesService } from '../application/services/branches.js';
import { failure } from './failure.js';

const dto = (b: BranchValue) => ({
  id: b.id,
  code: b.code,
  name: b.name,
  address: b.address,
  phone: b.phone,
  openingHours: b.openingHours,
  isActive: b.isActive,
  createdAt: b.createdAt.toISOString(),
  updatedAt: b.updatedAt.toISOString(),
});

// M1: mounted after requireAuth. Every signed-in role reads; POST and PATCH ask branch.manage
// before any query (BranchesService).
export function createBranchesRouter(service: BranchesService) {
  const router = Router();

  router.get('/', async (req, res) => {
    try {
      res.json({ items: (await service.list(req.auth!, req.query.includeInactive)).map(dto) });
    } catch (error) {
      failure(res, error);
    }
  });

  // M2.2: before /:id, so 'staff' is never read as a branch id.
  router.get('/staff', async (req, res) => {
    try {
      res.json({ items: await service.staff(req.auth!) });
    } catch (error) {
      failure(res, error);
    }
  });

  router.put('/staff/:userId', async (req, res) => {
    try {
      res.json({ staff: await service.assign(req.auth!, req.params.userId, req.body ?? {}) });
    } catch (error) {
      failure(res, error);
    }
  });

  router.post('/', async (req, res) => {
    try {
      res.status(201).json({ branch: dto(await service.create(req.auth!, req.body ?? {})) });
    } catch (error) {
      failure(res, error);
    }
  });

  router.patch('/:id', async (req, res) => {
    try {
      res.json({ branch: dto(await service.update(req.auth!, req.params.id, req.body ?? {})) });
    } catch (error) {
      failure(res, error);
    }
  });

  return router;
}
