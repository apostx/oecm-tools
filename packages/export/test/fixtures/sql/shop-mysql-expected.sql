-- shop-mysql-expected
--
-- A snapshot of Shop on MySQL; origin: expected
--
-- For MySQL.

CREATE DATABASE IF NOT EXISTS `crm`;

CREATE TABLE `crm`.`customers` (
  `id` int,
  `status` varchar(20)
) COMMENT = 'People who buy.';
