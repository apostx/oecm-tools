workspace "Bank \"core\"" "A made-up bank for the export tests." {
    model {
        properties {
            "structurizr.groupSeparator" "/"
        }

        auditor = person "Clerk (auditor)" {
            tags "role" "External"
        }
        clerk = person "Clerk (clerk)" {
            tags "role"
            perspectives {
                "Security" "Uses SSO"
            }
        }

        loose = softwareSystem "Loose" {
            properties {
                "technologies" "Go"
            }
            loose-part = container "Loose part" {
                loose-detail = component "Loose detail"
            }
        }
        other = softwareSystem "Bank (other)"

        group "Banking" {
            group "Retail" {
                bank = softwareSystem "Bank (bank)" {
                    tags "platform"
                    url "https://docs.example.com/bank"
                    properties {
                        "lifecycle" "active"
                        "links" "[{\"url\":\"https://docs.example.com/bank\"},{\"type\":\"runbook\",\"url\":\"https://docs.example.com/bank/runbook\"}]"
                        "owner" "team"
                    }
                }
                core = softwareSystem "Core banking" {
                    description "Keeps the accounts."
                    properties {
                        "description" "Long\ntext."
                        "parent" "bank"
                    }
                    ledger = container "Ledger" {
                        tags "service"
                        url "https://docs.example.com/ledger"
                        properties {
                            "critical" "true"
                            "links" "[{\"type\":\"docs\",\"url\":\"https://docs.example.com/ledger\"}]"
                            "tier" "1"
                        }
                        posting = component "Posting" {
                            tags "module"
                        }
                        rules = component "Rules" {
                            tags "module" "pure" "tested"
                            properties {
                                "parent" "posting"
                            }
                        }
                    }
                    web = container "Web" {
                        technology "React, TypeScript"
                        tags "website"
                        properties {
                            "source" "https://git.example.com/bank/web/tree/main/apps/web/"
                        }
                    }
                }

                group "Cards" {
                    cards-system = softwareSystem "Cards" {
                        tags "External"
                    }
                }
            }
        }

        bank-to-cards = bank -> cards-system "Issues cards" {
            perspectives {
                "Security" "mTLS" "high"
            }
        }
        core-replaces-other = core -> other "replaces" {
            tags "replaces"
        }
        api-needs-other = ledger -> other "depends on" {
            tags "depends-on"
            properties {
                "source" "ledger-api"
            }
        }
        clerk-uses-web = clerk -> web "Uses" "https" {
            tags "Synchronous"
        }
        web-calls-ledger = web -> ledger "Books payments" "grpc, protobuf" {
            tags "Asynchronous" "critical"
            properties {
                "target" "ledger-api"
            }
        }
        web-needs-ledger = web -> ledger "depends on" {
            tags "depends-on"
        }

        dev = deploymentEnvironment "Development"
        prod = deploymentEnvironment "Production (prod)" {
            cluster = deploymentNode "cluster" {
                technology "Kubernetes"
                tags "kubernetes-cluster"
                instances 3
                lb = infrastructureNode "lb" {
                    technology "Envoy"
                    tags "load-balancer"
                    properties {
                        "instances" "2"
                    }
                    perspectives {
                        "Operations" "Managed"
                    }
                }
                ns = deploymentNode "ns" {
                    description "The bank's namespace."
                    tags "namespace"
                    containerInstance ledger {
                        properties {
                            "endpoints" "[{\"interface\":\"ledger-api\",\"url\":\"https://ledger.example.com\"}]"
                            "instances" "2"
                            "version" "2.0.0"
                        }
                        perspectives {
                            "Operations" "Paged"
                        }
                        healthCheck "Health" "https://ledger.example.com/health" 30 5000
                    }
                }
            }
        }

        prod2 = deploymentEnvironment "Production (prod2)" {
            vm = deploymentNode "vm" {
                tags "virtual-machine"
                softwareSystemInstance cards-system {
                    description "Cards as a whole."
                    healthCheck "Ping" "https://cards.example.com/ping" 60 2000
                }
            }
        }

        vm-needs-cluster = vm -> cluster "depends on" {
            tags "depends-on"
        }
        lb-routes-to-ns = lb -> ns "Routes requests" {
            tags "routes-to"
        }
    }

    views {
        systemLandscape "landscape" {
            include *
            autoLayout
        }
        systemContext bank "bank-context" {
            include *
            autoLayout
        }
        systemContext core "core-context" {
            include *
            autoLayout
        }
        container core "core-containers" {
            include *
            autoLayout
        }
        systemContext loose "loose-context" {
            include *
            autoLayout
        }
        container loose "loose-containers" {
            include *
            autoLayout
        }
        systemContext other "other-context" {
            include *
            autoLayout
        }
        component ledger "ledger-components" {
            include *
            autoLayout
        }
        component loose-part "loose-part-components" {
            include *
            autoLayout
        }
        deployment * prod "prod-deployment" {
            include *
            autoLayout
        }
        deployment * prod2 "prod2-deployment" {
            include *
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
