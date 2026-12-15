workspace "Example platform" "The platform of Example Corp.\n\nIt covers payments and ordering." {
    model {
        customer = person "Customer" {
            tags "person" "External"
        }

        payment-provider = softwareSystem "Payment provider" {
            description "Takes card payments for the shop."
            tags "External"
            properties {
                "owner" "platform"
            }
        }

        group "Commerce" {
            shop = softwareSystem "Example shop" {
                description "Where customers buy from Example Corp."
                properties {
                    "owner" "platform"
                }
                orders__orders-api = container "Orders API" {
                    description "Takes and tracks orders."
                    technology "TypeScript, Node.js"
                    tags "service"
                    properties {
                        "owner" "orders/team"
                        "source" "https://git.example.com/shop/orders/tree/main/services/api/"
                    }
                    orders__order-validation = component "Order validation" {
                        tags "module"
                    }
                }
                orders__orders-db = container "Orders database" {
                    technology "PostgreSQL"
                    tags "database"
                    properties {
                        "owner" "orders/team"
                    }
                }
            }
        }

        orders__customer-places-orders = customer -> orders__orders-api "Places and tracks orders" "https" {
            tags "Synchronous"
            properties {
                "target" "orders/orders-http"
            }
        }
        orders__orders-api-charges-payments = orders__orders-api -> payment-provider "Charges payments" "https" {
            tags "Synchronous"
        }
        orders__orders-api-stores-orders = orders__orders-api -> orders__orders-db "Reads and writes orders" "SQL" {
            tags "Synchronous"
        }

        production = deploymentEnvironment "Production" {
            prod-cluster = deploymentNode "Production cluster" {
                technology "Kubernetes"
                tags "kubernetes-cluster"
                properties {
                    "owner" "platform"
                }
                containerInstance orders__orders-api {
                    properties {
                        "endpoints" "[{\"interface\":\"orders/orders-http\",\"url\":\"https://api.example.com/orders\"},{\"interface\":\"orders/orders-events\",\"url\":\"kafka://kafka.example.com:9092\"}]"
                        "environment" "production"
                        "instances" "3"
                        "version" "1.4.2"
                    }
                    healthCheck "Liveness" "https://api.example.com/orders/health" 60 1000
                }
            }
            prod-database = deploymentNode "Production database server" {
                technology "PostgreSQL 16"
                tags "database-server"
                properties {
                    "owner" "platform"
                }
                containerInstance orders__orders-db {
                    properties {
                        "environment" "production"
                        "version" "16.4"
                    }
                }
            }
            prod-gateway = deploymentNode "API gateway" {
                tags "load-balancer"
                properties {
                    "owner" "platform"
                }
            }
        }

        staging = deploymentEnvironment "Staging" {
            staging-cluster = deploymentNode "Staging cluster" {
                technology "Kubernetes"
                tags "kubernetes-cluster"
                properties {
                    "owner" "platform"
                }
            }
        }
    }

    views {
        systemLandscape "landscape" {
            include *
            autoLayout
        }
        systemContext shop "shop-context" {
            include *
            autoLayout
        }
        container shop "shop-containers" {
            include *
            autoLayout
        }
        component orders__orders-api "orders__orders-api-components" {
            include *
            autoLayout
        }
        deployment * production "production-deployment" {
            include *
            autoLayout
        }
        deployment * staging "staging-deployment" {
            include *
            autoLayout
        }
        dynamic shop "orders__ordering-flow" "Place order" {
            customer -> orders__orders-api "The customer sends the order to the orders API."
            orders__orders-api -> customer "The orders API tells the customer what is wrong."
            orders__orders-api -> orders__orders-db "The orders API stores the order."
            orders__orders-api -> payment-provider "The orders API asks the payment provider to charge the card."
            orders__orders-api -> customer "The orders API tells the customer that the payment failed."
            orders__orders-api -> customer "The orders API confirms the order to the customer."
            autoLayout
        }
        styles {
            element "Person" {
                shape person
            }
            element "database" {
                shape cylinder
            }
            element "queue" {
                shape pipe
            }
            element "website" {
                shape webbrowser
            }
        }
    }
}
