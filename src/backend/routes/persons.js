import { Router } from 'express';
import exportRoutes from './persons/exportRoutes.js';
import importRoutes from './persons/importRoutes.js';
import accountRoutes from './persons/accountRoutes.js';
import absenceRoutes from './persons/absenceRoutes.js';
import childrenRoutes from './persons/childrenRoutes.js';
import photoRoutes from './persons/photoRoutes.js';
import crudRoutes from './persons/crudRoutes.js';

const router = Router();

// Static & /me/* routes first, before /:id parameterized routes
router.use(exportRoutes);
router.use(importRoutes);
router.use(accountRoutes);
router.use(absenceRoutes);
router.use(childrenRoutes);
router.use(photoRoutes);
router.use(crudRoutes);

export default router;
