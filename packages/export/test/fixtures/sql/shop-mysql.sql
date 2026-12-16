-- Shop on MySQL
--
-- For MySQL.

CREATE DATABASE IF NOT EXISTS `crm`;

CREATE TABLE `customer-orders` (
  `id` bigint,
  `customer_id` int,
  PRIMARY KEY (`id`)
);

CREATE TABLE `crm`.`customers` (
  `id` int NOT NULL AUTO_INCREMENT,
  `status` ENUM('active', 'on ''hold''', 'back\\slash') DEFAULT 'active',
  `email` varchar(255) UNIQUE COMMENT 'Their ''e-mail''.',
  `bio` text COMMENT 'A path: C:\\home',
  `created_at` datetime DEFAULT (CURRENT_TIMESTAMP),
  `score` int CONSTRAINT `score_range` CHECK (score between 0 and 100),
  `location` point SRID 4326 NOT NULL,
  PRIMARY KEY USING HASH (`id`) COMMENT 'The customer number.',
  CONSTRAINT `customers_email_status` UNIQUE (`email`, `status`) COMMENT 'Once each.',
  FULLTEXT INDEX `customers_bio_idx` (`bio`),
  INDEX `customers_email_lower` (((lower(email))) DESC),
  INDEX `customers_created` (`created_at`) USING HASH COMMENT 'By time.',
  INDEX (`score`),
  INDEX (`score` ASC),
  SPATIAL INDEX `customers_location` (`location`)
) COMMENT = 'People who buy.';

INSERT INTO `crm`.`customers` (`id`, `status`, `email`, `bio`, `score`, `location`) VALUES
  (1, 'active', 'a''b@example.com', 'C:\\temp', DEFAULT, ST_GeomFromText('POINT(1 2)', 4326)),
  (2, DEFAULT, 'b@example.com', DEFAULT, 50, ST_SRID(POINT(3, 4), 4326));

ALTER TABLE `customer-orders` ADD CONSTRAINT `customer_orders_customer_fk` FOREIGN KEY (`customer_id`) REFERENCES `crm`.`customers` (`id`) ON UPDATE CASCADE;
ALTER TABLE `customer-orders` ADD FOREIGN KEY (`customer_id`) REFERENCES `crm`.`customers` (`id`) ON DELETE SET NULL;
